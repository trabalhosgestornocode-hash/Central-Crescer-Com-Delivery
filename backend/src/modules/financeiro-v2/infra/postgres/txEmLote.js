// Transação EM LOTE do adaptador PostgreSQL (opt-in: transacao(fn, { escopo, lote: true })).
//
// Para operações que gravam centenas de registros numa só transação (aplicar propostas, conciliação do iFood, gerar propostas).
// Em produção cada ida ao banco custa ~60 ms; o custo dessas operações era dominado por idas, não por trabalho.
// Esta camada NÃO muda nenhuma regra: ela só reduz idas, e o núcleo continua escrevendo `tx.inserir/atualizar/...` como antes.
//
//   1. LEITURAS EM CACHE: buscarPorChave, obter e listar({ onde }) são lidos uma vez e reutilizados dentro da transação.
//      O cache é DESCARTADO sempre que uma trava nova é obtida (as leituras seguintes enxergam o que a trava protegia) e é
//      mantido coerente com as gravações da própria transação (o que a transação grava, ela mesma enxerga).
//   2. TRAVAS NÃO REPETIDAS: a mesma trava (ou uma compartilhada com a exclusiva já tomada) não volta ao banco.
//   3. GRAVAÇÃO ADIADA E AGRUPADA: inserir/atualizar/anexarHistorico entram numa fila e saem em poucos comandos
//      (um INSERT de várias linhas por tabela, um UPDATE de várias linhas por tabela e rodada, um INSERT do histórico).
//      A fila é descarregada ANTES de qualquer leitura que precise vê-la no banco (listar com predicado, paginar, agregar...)
//      e antes do COMMIT. As chaves estrangeiras e as conferências de conservação/histórico são ADIADAS até o COMMIT no banco
//      (initially deferred), então a ordem entre tabelas não altera nenhuma garantia.
//   4. MARCAS (savepoint em memória): `marca()` / `desfazerAte()` / `liberarMarca()` isolam a falha de UMA operação dentro do lote.
//      Se nada foi ao banco desde a marca, desfazer é só descartar a fila; se algo foi, um SAVEPOINT real foi aberto antes.
//
// A fila só existe na memória da transação: se a transação cai, nada foi confirmado (o banco desfaz o que foi enviado).
import { CODIGO, falhar } from "../../dominio/erros.js";
import { congelar } from "../../dominio/validacao.js";
import { ORDEM_DE_GRAVACAO } from "../../contratos/repositorio.js";

const igual = (a, b) => a === b || (a !== null && a !== undefined && b !== null && b !== undefined && String(a) === String(b));
const vazio = (v) => v === null || v === undefined;
const atendeOnde = (r, onde) => Object.entries(onde).every(([campo, valor]) => (vazio(valor) ? vazio(r[campo]) : igual(r[campo], valor)));
const chaveDoOnde = (onde) => JSON.stringify(Object.keys(onde).sort().map((k) => [k, onde[k] ?? null]));
const PASSAGEM = new Set(["CONCESSAO"]);
const BLOCO_DIRETO = 500;
const ordemDe = (r) => r[ORDEM_DE_GRAVACAO] ?? Infinity;
/** Cópia congelada que preserva a ordem de gravação (usada para manter listas em cache na ordem do banco). */
function copiaComOrdem(registro, ordem) {
  const c = structuredClone(registro);
  if (ordem !== undefined && ordem !== Infinity) Object.defineProperty(c, ORDEM_DE_GRAVACAO, { value: ordem });
  return congelar(c);
}

/**
 * @param {object} base a transação comum (criarTx) — fornece as operações reais
 * @param {{ limiteDaFila?: number }} [opcoes]
 */
export function criarTxEmLote(base, { limiteDaFila = 4000 } = {}) {
  /** Fila de gravações de dados (inserir/atualizar), em ordem, e fila de histórico (só inserção, em ordem). */
  let fila = [];
  let historicos = [];
  /** Última versão de cada registro gravado na fila (ainda não está no banco): tipo → id → registro. */
  const sujos = new Map();
  /** Tipos com atualização que mudou a chave de idempotência (a busca por chave não pode confiar no banco sem descarregar). */
  const chaveSuja = new Set();
  const cache = { id: new Map(), chave: new Map(), lista: new Map() };
  const travas = new Map();
  let marcaAtiva = null;
  let escopoVisto = null;

  const mapa = (m, k) => { let x = m.get(k); if (!x) { x = new Map(); m.set(k, x); } return x; };
  const invalidar = () => { cache.id.clear(); cache.chave.clear(); cache.lista.clear(); };
  const conferirEscopo = (e) => {
    const k = `${e.organizacaoId}|${e.unidadeId}`;
    if (escopoVisto === null) escopoVisto = k;
    else if (escopoVisto !== k) falhar(CODIGO.ESCOPO_NAO_AUTORIZADO, "Transação em lote atende um único escopo.");
  };

  // ------------------------------------------------------------------ cache coerente com as gravações da própria transação
  function refletirNoCache(tipo, antigo, novo, ehInsercao = false) {
    mapa(cache.id, tipo).set(novo.id, novo);
    const chaves = mapa(cache.chave, tipo);
    if (antigo?.chaveIdempotencia && antigo.chaveIdempotencia !== novo.chaveIdempotencia) chaves.delete(antigo.chaveIdempotencia);
    if (novo.chaveIdempotencia) chaves.set(novo.chaveIdempotencia, novo);
    const listas = cache.lista.get(tipo);
    if (!listas) return;
    for (const [chaveDaLista, { onde, itens }] of [...listas]) {
      const pos = itens.findIndex((x) => x.id === novo.id);
      const entra = atendeOnde(novo, onde);
      if (pos >= 0 && entra) itens[pos] = novo;
      else if (pos >= 0) itens.splice(pos, 1);
      else if (entra) {
        // Inserção nova cai no fim (maior ordem de gravação). Um registro que JÁ existia e passou a atender o filtro teria posição
        // própria: descarta a lista (a próxima leitura refaz no banco, com a fila descarregada).
        if (ehInsercao) itens.push(novo);
        else if (ordemDe(novo) === Infinity) listas.delete(chaveDaLista);
        else {
          // Registro que já existia e passou a atender o filtro: entra na posição da sua ordem de gravação.
          const posicao = itens.findIndex((x) => ordemDe(x) > ordemDe(novo));
          itens.splice(posicao < 0 ? itens.length : posicao, 0, novo);
        }
      }
    }
  }

  function anotarSujo(tipo, antigo, novo) {
    mapa(sujos, tipo).set(novo.id, novo);
    if (antigo === undefined) return;
    if ((antigo?.chaveIdempotencia ?? null) !== (novo.chaveIdempotencia ?? null)) chaveSuja.add(tipo);
  }
  const temSujo = (tipo) => (sujos.get(tipo)?.size ?? 0) > 0;
  /** Só sem marca ativa: o que uma marca pode desfazer precisa continuar passando pela fila. */
  const diretoAoBanco = (lista) => !marcaAtiva && lista.length >= BLOCO_DIRETO && lista.every((x) => x?.id && x.organizacaoId && x.unidadeId);
  const sujoPorChave = (tipo, chave) => { for (const r of sujos.get(tipo)?.values() ?? []) if (r.chaveIdempotencia === chave) return r; return undefined; };
  const copiaDaLista = (itens) => [...itens];

  // ------------------------------------------------------------------ descarga da fila
  /** Agrupa uma sequência de gravações em comandos: corridas de INSERT por tabela e rodadas de UPDATE (uma linha por registro). */
  async function enviar(itens, { reordenar = false } = {}) {
    // Sem troca de chave de idempotência na fila, INSERT e UPDATE não dependem da ordem entre si (as chaves estrangeiras e as
    // conferências de conservação são adiadas até o COMMIT): todos os INSERT saem juntos (um por tabela), depois os UPDATE em rodadas.
    // Com troca de chave (uma chave liberada e reutilizada na mesma fila), a ordem original é respeitada.
    if (reordenar) itens = [...itens.filter((x) => x.op === "inserir"), ...itens.filter((x) => x.op === "atualizar")];
    let i = 0;
    while (i < itens.length) {
      if (itens[i].op === "inserir") {
        const porTipo = new Map();
        while (i < itens.length && itens[i].op === "inserir") { mapa(porTipo, itens[i].tipo); (porTipo.get(itens[i].tipo).lista ??= []).push(itens[i].registro); i += 1; }
        for (const [tipo, m] of porTipo) await base.inserirVarios(tipo, m.lista);
      } else {
        const corrida = [];
        while (i < itens.length && itens[i].op === "atualizar") { corrida.push(itens[i]); i += 1; }
        // Rodadas: o gatilho do banco exige versão +1 por comando, então o mesmo registro não pode aparecer duas vezes na rodada.
        const rodadas = [];
        for (const it of corrida) {
          let r = rodadas.find((x) => !x.ids.has(`${it.tipo}|${it.registro.id}`));
          if (!r) { r = { ids: new Set(), porTipo: new Map() }; rodadas.push(r); }
          r.ids.add(`${it.tipo}|${it.registro.id}`);
          mapa(r.porTipo, it.tipo);
          (r.porTipo.get(it.tipo).lista ??= []).push({ registro: it.registro, versaoEsperada: it.versaoEsperada });
        }
        for (const r of rodadas) for (const [tipo, m] of r.porTipo) await base.atualizarVarios(tipo, m.lista);
      }
    }
  }

  /** Envia ao banco o que está na fila. Com marca ativa, o que veio antes dela sai primeiro e um SAVEPOINT cobre o resto. */
  async function descarregar() {
    if (!fila.length && !historicos.length) return;
    const pendentes = fila;
    const hist = historicos;
    const reordenar = chaveSuja.size === 0;
    fila = [];
    historicos = [];
    sujos.clear();
    chaveSuja.clear();
    if (marcaAtiva && !marcaAtiva.pontoAberto) {
      const antes = pendentes.slice(0, marcaAtiva.posicaoDaFila);
      const depois = pendentes.slice(marcaAtiva.posicaoDaFila);
      const histAntes = hist.slice(0, marcaAtiva.posicaoDoHistorico);
      const histDepois = hist.slice(marcaAtiva.posicaoDoHistorico);
      await enviar(antes, { reordenar });
      if (histAntes.length) await base.anexarHistoricos(histAntes);
      await base.abrirPontoDeRetorno();
      marcaAtiva.pontoAberto = true;
      marcaAtiva.posicaoDaFila = 0;
      marcaAtiva.posicaoDoHistorico = 0;
      await enviar(depois, { reordenar });
      if (histDepois.length) await base.anexarHistoricos(histDepois);
      return;
    }
    if (marcaAtiva) { marcaAtiva.posicaoDaFila = 0; marcaAtiva.posicaoDoHistorico = 0; }
    await enviar(pendentes, { reordenar });
    if (hist.length) await base.anexarHistoricos(hist);
  }

  const descarregarSe = async (tipo) => { if (temSujo(tipo)) await descarregar(); };
  const aoEnfileirar = async () => { if (fila.length + historicos.length >= limiteDaFila) await descarregar(); };

  return {
    // ---------------------------------------------------------------- escrita
    async inserir(tipo, registro) {
      if (PASSAGEM.has(tipo)) { await descarregar(); invalidar(); return base.inserir(tipo, registro); }
      if (!registro?.id || !registro.organizacaoId || !registro.unidadeId) falhar(CODIGO.REPOSITORIO_INVALIDO, "Registro sem id/organização/unidade.");
      conferirEscopo(registro);
      const novo = congelar(structuredClone(registro));
      fila.push({ op: "inserir", tipo, registro: novo });
      anotarSujo(tipo, undefined, novo);
      refletirNoCache(tipo, null, novo, true);
      await aoEnfileirar();
    },
    async atualizar(tipo, registro, versaoEsperada) {
      if (PASSAGEM.has(tipo)) { await descarregar(); invalidar(); return base.atualizar(tipo, registro, versaoEsperada); }
      if (!registro?.id || !registro.organizacaoId || !registro.unidadeId) falhar(CODIGO.REPOSITORIO_INVALIDO, "Registro sem id/organização/unidade.");
      if (registro.versao !== versaoEsperada + 1) falhar(CODIGO.CONFLITO_VERSAO, "O registro foi alterado por outra operação. Recarregue e tente de novo.", { tipo });
      conferirEscopo(registro);
      const antigo = sujos.get(tipo)?.get(registro.id) ?? cache.id.get(tipo)?.get(registro.id);
      const novo = copiaComOrdem(registro, antigo ? ordemDe(antigo) : undefined);
      fila.push({ op: "atualizar", tipo, registro: novo, versaoEsperada });
      anotarSujo(tipo, antigo ?? null, novo);
      refletirNoCache(tipo, antigo ?? null, novo);
      await aoEnfileirar();
    },
    // Bloco grande (importação) vai direto ao banco: a fila guardaria uma CÓPIA de cada registro, e o cache a reteria até o
    // fim da transação. Fora da fila, a leitura seguinte desse tipo volta ao banco (e enxerga o que a transação gravou).
    async inserirVarios(tipo, registros) {
      if (!diretoAoBanco(registros)) { for (const r of registros) await this.inserir(tipo, r); return; }
      registros.forEach(conferirEscopo);
      await descarregar();
      await base.inserirVarios(tipo, registros);
      cache.id.delete(tipo); cache.chave.delete(tipo); cache.lista.delete(tipo);
    },
    async anexarHistorico(evento) {
      if (!evento?.id || !evento.organizacaoId || !evento.unidadeId) falhar(CODIGO.REPOSITORIO_INVALIDO, "Registro sem id/organização/unidade.");
      historicos.push(congelar(structuredClone(evento)));
      await aoEnfileirar();
    },
    async anexarHistoricos(eventos) {
      if (!diretoAoBanco(eventos)) { for (const e of eventos) await this.anexarHistorico(e); return; }
      eventos.forEach(conferirEscopo);
      await descarregar();
      await base.anexarHistoricos(eventos);
    },

    // ---------------------------------------------------------------- leitura
    async obter(escopo, tipo, id) {
      conferirEscopo(escopo);
      const sujo = sujos.get(tipo)?.get(id);
      if (sujo) return sujo;
      const c = cache.id.get(tipo);
      if (c?.has(id)) return c.get(id);
      const r = await base.obter(escopo, tipo, id);
      mapa(cache.id, tipo).set(id, r);
      return r;
    },
    async buscarPorChave(escopo, tipo, chave) {
      conferirEscopo(escopo);
      const sujo = sujoPorChave(tipo, chave);
      if (sujo) return sujo;
      const c = cache.chave.get(tipo);
      if (c?.has(chave)) return c.get(chave);
      if (chaveSuja.has(tipo)) await descarregar();
      const r = await base.buscarPorChave(escopo, tipo, chave);
      mapa(cache.chave, tipo).set(chave, r);
      if (r) mapa(cache.id, tipo).set(r.id, r);
      return r;
    },
    /** Pré-carrega, numa consulta, as chaves que a operação vai procurar (o que não existir fica registrado como ausente). */
    async carregarPorChaves(escopo, tipo, chaves) {
      conferirEscopo(escopo);
      if (!chaves.length) return;
      await descarregarSe(tipo);
      const achados = await base.buscarPorChaves(escopo, tipo, chaves);
      for (const chave of new Set(chaves)) {
        if (sujoPorChave(tipo, chave)) continue;
        const r = achados.get(chave) ?? null;
        mapa(cache.chave, tipo).set(chave, r);
        if (r) mapa(cache.id, tipo).set(r.id, r);
      }
    },
    /**
     * Pré-carrega listas `listar(tipo, { onde: { ...fixo, [campo]: valor } })` para vários valores de `campo` com poucas consultas
     * (o que não existir fica registrado como lista vazia). Resultado idêntico ao de uma `listar` por valor, na mesma ordem de gravação.
     */
    async precarregarListasPorLista(escopo, tipo, fixo, campo, valores) {
      conferirEscopo(escopo);
      const unicos = [...new Set(valores.map(String))];
      if (!unicos.length) return;
      await descarregarSe(tipo);
      const listas = mapa(cache.lista, tipo);
      const porValor = new Map(unicos.map((v) => [v, []]));
      const TAM = 100;
      const PAGINA = 500;
      for (let i = 0; i < unicos.length; i += TAM) {
        const parte = unicos.slice(i, i + TAM);
        for (let deslocamento = 0; ; deslocamento += PAGINA) {
          const { itens } = await base.paginar(escopo, tipo, { onde: fixo, em: { [campo]: parte }, limite: PAGINA, deslocamento, contar: false });
          for (const r of itens) { mapa(cache.id, tipo).set(r.id, r); porValor.get(String(r[campo]))?.push(r); }
          if (itens.length < PAGINA) break;
        }
      }
      for (const [valor, itens] of porValor) listas.set(chaveDoOnde({ ...fixo, [campo]: valor }), { onde: { ...fixo, [campo]: valor }, itens });
    },
    /** Vários registros por id numa consulta (reservados até o fim da transação); alimenta o cache de `obter`. */
    async obterVarios(escopo, tipo, ids) {
      conferirEscopo(escopo);
      const lista = [];
      const faltam = [];
      for (const id of new Set(ids)) {
        const sujo = sujos.get(tipo)?.get(id);
        if (sujo) lista.push(sujo);
        else if (cache.id.get(tipo)?.has(id)) { const r = cache.id.get(tipo).get(id); if (r) lista.push(r); } else faltam.push(id);
      }
      if (faltam.length) {
        const doBanco = await base.obterVarios(escopo, tipo, faltam);
        const vistos = new Set();
        for (const r of doBanco) { mapa(cache.id, tipo).set(r.id, r); vistos.add(r.id); lista.push(r); }
        for (const id of faltam) if (!vistos.has(id)) mapa(cache.id, tipo).set(id, null);
      }
      return lista;
    },
    async buscarPorChaves(escopo, tipo, chaves) {
      conferirEscopo(escopo);
      await descarregarSe(tipo);
      return base.buscarPorChaves(escopo, tipo, chaves);
    },
    async listar(escopo, tipo, filtro) {
      conferirEscopo(escopo);
      const semPredicado = filtro && typeof filtro === "object" && !filtro.predicado;
      const onde = filtro === undefined || filtro === null ? {} : semPredicado ? (filtro.onde ?? {}) : null;
      if (onde === null) { await descarregarSe(tipo); return base.listar(escopo, tipo, filtro); }
      const k = chaveDoOnde(onde);
      const listas = mapa(cache.lista, tipo);
      const guardada = listas.get(k);
      if (guardada) return copiaDaLista(guardada.itens);
      await descarregarSe(tipo);
      const itens = await base.listar(escopo, tipo, { onde });
      listas.set(k, { onde, itens });
      for (const r of itens) mapa(cache.id, tipo).set(r.id, r);
      return copiaDaLista(itens);
    },
    async listarHistorico(escopo, filtro) {
      conferirEscopo(escopo);
      if (historicos.length) await descarregar();
      return base.listarHistorico(escopo, filtro);
    },
    async paginar(escopo, tipo, pedido) {
      conferirEscopo(escopo);
      // Consulta por LISTA DE IDS (com igualdades simples): o que ainda está na fila é respondido na memória (a fila é a versão mais
      // recente desses registros) e só o restante vai ao banco — sem descarregar a fila a cada consulta.
      const so = pedido && typeof pedido === "object" ? Object.keys(pedido) : [];
      const porIds = so.length && so.every((k) => ["em", "onde", "limite", "contar"].includes(k)) && pedido.em && Object.keys(pedido.em).length === 1 && Array.isArray(pedido.em.id)
        && !pedido.deslocamento && (pedido.limite ?? 50) >= pedido.em.id.length;
      if (!porIds) { await descarregarSe(tipo); return base.paginar(escopo, tipo, pedido); }
      const onde = pedido.onde ?? {};
      const pendentesDoTipo = sujos.get(tipo);
      const itens = [];
      const restantes = [];
      for (const id of new Set(pedido.em.id.map(String))) {
        const sujo = pendentesDoTipo?.get(id);
        if (sujo) { if (atendeOnde(sujo, onde)) itens.push(sujo); } else restantes.push(id);
      }
      if (restantes.length) {
        const { itens: doBanco } = await base.paginar(escopo, tipo, { onde, em: { id: restantes }, limite: Math.max(1, restantes.length), contar: false });
        itens.push(...doBanco);
      }
      return { itens, total: pedido.contar === false ? null : itens.length };
    },
    async agregar(escopo, tipo, pedido) { conferirEscopo(escopo); await descarregarSe(tipo); return base.agregar(escopo, tipo, pedido); },

    // ---------------------------------------------------------------- travas
    async travar(escopo, recurso, modo) {
      conferirEscopo(escopo);
      const atual = travas.get(recurso);
      if (atual === "EXCLUSIVA" || (atual === "COMPARTILHADA" && modo === "COMPARTILHADA")) return;
      await base.travar(escopo, recurso, modo);
      travas.set(recurso, modo);
      // Trava pedida DENTRO de uma operação isolada: se a operação falhar, o ROLLBACK TO SAVEPOINT a libera no banco; o registro
      // local precisa acompanhar (senão a próxima operação acharia que a trava ainda está tomada e seguiria sem ela).
      marcaAtiva?.travas.push(recurso);
      // Trava nova: o que se leu antes dela pode ter sido alterado por quem a segurava. As leituras seguintes refazem.
      invalidar();
    },

    // ---------------------------------------------------------------- isolamento de falha de uma operação dentro do lote
    /** Abre uma marca. Só uma por vez (as operações do lote não se aninham). */
    async marca() {
      if (marcaAtiva) falhar(CODIGO.REPOSITORIO_INVALIDO, "Marca já aberta nesta transação.");
      marcaAtiva = { posicaoDaFila: fila.length, posicaoDoHistorico: historicos.length, pontoAberto: false, travas: [] };
      return marcaAtiva;
    },
    /** Desfaz TUDO o que foi gravado desde a marca (fila e, se já enviado, o SAVEPOINT) e esquece o cache. */
    async desfazerAte(marca) {
      if (marca !== marcaAtiva) falhar(CODIGO.REPOSITORIO_INVALIDO, "Marca inválida.");
      if (marca.pontoAberto) await base.voltarAoPontoDeRetorno();
      fila = fila.slice(0, marca.posicaoDaFila);
      historicos = historicos.slice(0, marca.posicaoDoHistorico);
      sujos.clear();
      for (const it of fila) { mapa(sujos, it.tipo).set(it.registro.id, it.registro); }
      chaveSuja.clear();
      for (const recurso of marca.travas) travas.delete(recurso); // refeitas (ou confirmadas como tomadas) na próxima vez que forem pedidas
      invalidar();
      marcaAtiva = null;
    },
    async liberarMarca(marca) {
      if (marca !== marcaAtiva) falhar(CODIGO.REPOSITORIO_INVALIDO, "Marca inválida.");
      if (marca.pontoAberto) await base.liberarPontoDeRetorno();
      marcaAtiva = null;
    },

    /** Chamado pelo adaptador antes do COMMIT (e por quem precisar do estado no banco). */
    descarregar,
    /** Estatística de teste: o que ainda está na fila. */
    pendentes: () => ({ gravacoes: fila.length, historicos: historicos.length }),
  };
}
