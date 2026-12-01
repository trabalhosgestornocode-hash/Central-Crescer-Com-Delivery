// Armazenamento em MEMÓRIA do MOVA — simulação/demonstração e testes rápidos. MESMO contrato de infra/postgres.js (a versão
// durável, Execução 02): eventos, participantes, propostas (com transição condicional), histórico, documentos, mensagens
// pendentes, caixa de saída, aprovações e auditoria. Tudo separado por organização + unidade.
import { randomUUID } from "node:crypto";
import { linhaDoRecebido } from "../dominio/documentos.js";

export const ESTADO_PROPOSTA_MOVA = Object.freeze({ AGUARDANDO_REVISAO: "AGUARDANDO_REVISAO", APLICANDO: "APLICANDO", APLICADA: "APLICADA", REJEITADA: "REJEITADA" });
const TRANSICOES = { AGUARDANDO_REVISAO: ["APLICANDO", "REJEITADA"], APLICANDO: ["APLICADA", "AGUARDANDO_REVISAO"] };
const chave = (e) => `${e.organizacaoId}|${e.unidadeId}`;

export function criarArmazenamentoMemoria({ gerarId = randomUUID, relogio = () => new Date() } = {}) {
  const eventos = new Map();
  const participantes = new Map();
  const propostas = new Map();
  const propostaPorChave = new Map();
  const historico = [];
  const documentos = new Map();
  const conferencias = new Map(); // sha256 → conferências em ordem (estado atual = a última)
  const pendentes = new Map();
  const saida = [];
  const aprovacoes = [];
  const auditoria = [];
  const conversas = new Map();
  const retratos = new Map();
  const avisosDiarios = new Map();
  const politicas = [];
  const operacoes = new Map();
  const notas = new Map();
  const envios = new Map();
  const marcos = new Map();
  const notificacoes = new Map();
  const itensNotificacao = new Map();
  const metricasAtendimento = new Map();
  const automacoes = new Map();
  const cadastrados = [];

  return Object.freeze({
    eventos: Object.freeze({
      async registrar(e) { if (eventos.has(e.eventoId)) return { novo: false }; eventos.set(e.eventoId, e); return { novo: true }; },
      /** Por eventoId; com grupoId, pela mensagemId DENTRO do grupo (mensagem respondida). */
      async obter(id, grupoId = null) { return grupoId ? [...eventos.values()].find((e) => e.mensagemId === id && e.grupoId === grupoId) ?? null : eventos.get(id) ?? null; },
    }),
    participantes: Object.freeze({
      async registrar({ grupoId, participanteId, nomeExibicao = null }) {
        const k = `${grupoId}|${participanteId}`;
        const atual = participantes.get(k);
        participantes.set(k, { grupoId, participanteId, nomeExibicao: nomeExibicao ?? atual?.nomeExibicao ?? null, mensagens: (atual?.mensagens ?? 0) + 1 });
        return { novo: !atual };
      },
      async listar(grupoId) { return [...participantes.values()].filter((p) => p.grupoId === grupoId); },
    }),
    propostas: Object.freeze({
      async criar(escopo, dados) {
        const existente = propostaPorChave.get(dados.chaveIdempotencia);
        if (existente) return { proposta: propostas.get(existente), repetida: true };
        const p = Object.freeze({ id: gerarId(), organizacaoId: escopo.organizacaoId, unidadeId: escopo.unidadeId, estado: ESTADO_PROPOSTA_MOVA.AGUARDANDO_REVISAO, simulada: true, versao: 1, resultado: null, criadaEm: relogio().toISOString(), ...dados });
        propostas.set(p.id, p);
        propostaPorChave.set(dados.chaveIdempotencia, p.id);
        return { proposta: p, repetida: false };
      },
      async listar(escopo) { return [...propostas.values()].filter((p) => chave(p) === chave(escopo)); },
      async obter(escopo, id) { const p = propostas.get(id); return p && chave(p) === chave(escopo) ? p : null; },
      /** 25/11: propostas geradas por um evento (retomada pela citação da resposta do MOVA). */
      async porEvento(eventoId) { return [...propostas.values()].filter((p) => p.eventoId === eventoId); },
      async anotar(escopo, id, alteracoes) {
        const p = propostas.get(id);
        if (!p || chave(p) !== chave(escopo) || p.estado !== "AGUARDANDO_REVISAO") return null;
        const nova = Object.freeze({ ...p, ...alteracoes, versao: p.versao + 1 });
        propostas.set(id, nova);
        return nova;
      },
      async transicionar(escopo, id, de, para, resultado = null) {
        const p = propostas.get(id);
        if (!p || chave(p) !== chave(escopo) || p.estado !== de || !TRANSICOES[de]?.includes(para)) return null;
        const nova = Object.freeze({ ...p, estado: para, versao: p.versao + 1, resultado: resultado ?? p.resultado });
        propostas.set(id, nova);
        return nova;
      },
      async quantidade() { return propostas.size; },
    }),
    historico: Object.freeze({
      async registrar(entrada) { historico.push(Object.freeze({ id: gerarId(), em: relogio().toISOString(), ...entrada })); },
      async listar({ organizacaoId, unidadeId }) { return historico.filter((h) => (h.organizacaoId ?? null) === organizacaoId && (h.unidadeId ?? null) === unidadeId); },
      async todos() { return [...historico]; },
      /** 27/11: decisões de um evento (unidades envolvidas na mensagem que a pessoa citou). */
      async porEvento(eventoId) { return historico.filter((h) => h.eventoId === eventoId); },
      async temDecisao(eventoId) {
        const doEvento = historico.filter((h) => h.eventoId === eventoId);
        const corte = doEvento.map((h) => h.decisao).lastIndexOf("REPROCESSAR");
        return doEvento.slice(corte + 1).some((h) => !["FALHOU", "REPROCESSAR"].includes(h.decisao));
      },
    }),
    documentos: Object.freeze({
      async visto(sha256) { return documentos.get(sha256) ?? null; },
      async marcar(sha256, dados) { if (!documentos.has(sha256)) documentos.set(sha256, Object.freeze({ ...dados })); },
      async porChave({ organizacaoId, chave }) { return [...documentos.values()].find((d) => d.organizacaoId === organizacaoId && d.leitura?.chaveDocumento === chave) ?? null; },
      async porTransacao({ organizacaoId, idTransacao }) { return [...documentos.values()].find((d) => d.organizacaoId === organizacaoId && d.leitura?.idTransacao === idTransacao) ?? null; },
    }),
    // Agente 2 — documentos recebidos SEM leitura e a conferência humana deles (trilha só de inclusão, como mova.auditoria).
    documentosRecebidos: Object.freeze({
      async listar({ organizacaoId, unidadeId, limite = 200 }) {
        return [...documentos.entries()].filter(([, d]) => d.organizacaoId === organizacaoId && d.unidadeId === unidadeId && d.leitura?.modo === "SEM_LEITURA")
          .map(([sha256, d]) => linhaDoRecebido(sha256, d, conferencias.get(sha256) ?? [])).sort((x, y) => y.recebidoEm.localeCompare(x.recebidoEm)).slice(0, limite);
      },
      async obter({ organizacaoId, unidadeId, sha256 }) {
        const d = documentos.get(sha256);
        return d && d.organizacaoId === organizacaoId && d.unidadeId === unidadeId && d.leitura?.modo === "SEM_LEITURA" ? linhaDoRecebido(sha256, d, conferencias.get(sha256) ?? []) : null;
      },
      async conferir({ organizacaoId, unidadeId, sha256, versao, por, ...dados }) {
        const d = documentos.get(sha256);
        if (!d || d.organizacaoId !== organizacaoId || d.unidadeId !== unidadeId || d.leitura?.modo !== "SEM_LEITURA") return null;
        const lista = conferencias.get(sha256) ?? [];
        if (lista.length !== versao) throw Object.assign(new Error("versão"), { codigo: "CONFLITO_VERSAO" });
        lista.push(Object.freeze({ ...dados, organizacaoId, unidadeId, por, em: relogio().toISOString() }));
        conferencias.set(sha256, lista);
        auditoria.push(Object.freeze({ acao: "DOCUMENTO_CONFERENCIA", atorTipo: "USUARIO", atorRef: por, alvo: sha256, dados: { ...dados, organizacaoId, unidadeId, versao } }));
        return linhaDoRecebido(sha256, d, lista);
      },
    }),
    mensagens: Object.freeze({
      async lembrar(mensagemId, { grupoId, pendente }) { if (pendente) pendentes.set(mensagemId, { grupoId, pendente, criadaEm: relogio() }); else pendentes.delete(mensagemId); },
      async tomarPendente(mensagemId, { podeConfirmar = () => true, validadeMs = null } = {}) {
        const p = pendentes.get(mensagemId) ?? null;
        if (!p) return null;
        if (!podeConfirmar(p.pendente?.evento, p.pendente)) return { outroParticipante: true };
        if (validadeMs !== null && p.criadaEm < new Date(relogio().getTime() - validadeMs)) return { expirada: true };
        pendentes.delete(mensagemId); return p;
      },
      /** 24/11 — citação exata (mesma regra do Postgres): pendência aberta do evento nesta conversa, dentro da validade. */
      async tomarPendenteDoEvento({ eventoId, grupoId, validadeMs, podeConfirmar = () => true }) {
        const candidatas = [...pendentes.entries()].filter(([, x]) => x.grupoId === grupoId && x.pendente?.evento?.eventoId === eventoId).sort((a, b) => b[1].criadaEm - a[1].criadaEm);
        if (!candidatas.length) return null;
        const [chave, x] = candidatas[0];
        if (!podeConfirmar(x.pendente?.evento, x.pendente)) return { outroParticipante: true };
        if (x.criadaEm < new Date(relogio().getTime() - validadeMs)) return { expirada: true };
        pendentes.delete(chave);
        return { grupoId: x.grupoId, pendente: x.pendente };
      },
      /** 24/11 — a mesma pendência da memória curta, só lida (não resolve). */
      async verPendenteRecente({ grupoId, participanteId, validadeMs }) {
        const desde = new Date(relogio().getTime() - validadeMs);
        const [id, p] = [...pendentes.entries()].filter(([, x]) => x.grupoId === grupoId && x.pendente?.evento?.participanteId === participanteId && x.criadaEm >= desde)
          .sort((a, b) => b[1].criadaEm - a[1].criadaEm)[0] ?? [];
        return id ? { mensagemId: id, grupoId: p.grupoId, pendente: p.pendente } : null;
      },
      /** 26/11 — colaboração: pendências ABERTAS da conversa (qualquer participante), só lidas, mais recentes primeiro. */
      async pendentesDoGrupo({ grupoId, validadeMs, limite = 5 }) {
        const desde = new Date(relogio().getTime() - validadeMs);
        return [...pendentes.entries()].filter(([, x]) => x.grupoId === grupoId && x.criadaEm >= desde)
          .sort((a, b) => b[1].criadaEm - a[1].criadaEm).slice(0, limite)
          .map(([id, p]) => ({ mensagemId: id, grupoId: p.grupoId, pendente: p.pendente }));
      },
      /** 26/11 — existe pendência aberta com este id de mensagem nesta conversa? (citação do documento por outra pessoa) */
      async temPendenteAberta({ mensagemId, grupoId }) { const p = pendentes.get(mensagemId); return Boolean(p && p.grupoId === grupoId); },
      /** 15A — memória curta (mesma regra do Postgres): mais recente da mesma conversa e participante, depois de `desde`. */
      async tomarPendenteRecente({ grupoId, participanteId, validadeMs }) {
        const desde = new Date(relogio().getTime() - validadeMs);
        const [id, p] = [...pendentes.entries()].filter(([, x]) => x.grupoId === grupoId && x.pendente?.evento?.participanteId === participanteId && x.criadaEm >= desde)
          .sort((a, b) => b[1].criadaEm - a[1].criadaEm)[0] ?? [];
        if (!id) return null;
        pendentes.delete(id);
        return p;
      },
    }),
    /** Agente 2 — continuidade (mesma regra do Postgres). */
    conversas: Object.freeze({
      async registrar({ grupoId, participanteId, unidadeId = null, consulta = null, contexto = null, validadeMs }) {
        const k = `${grupoId}|${participanteId}`; const atual = conversas.get(k);
        // O recorte (período) pertence à consulta: nova consulta substitui o contexto; sem consulta nova, mantém o anterior.
        conversas.set(k, { ate: relogio().getTime() + validadeMs, unidadeId: unidadeId ?? atual?.unidadeId ?? null, consulta: consulta ?? atual?.consulta ?? null, contexto: consulta ? contexto : atual?.contexto ?? null });
      },
      async obter({ grupoId, participanteId }) {
        const c = conversas.get(`${grupoId}|${participanteId}`);
        return c && c.ate > relogio().getTime() ? { unidadeId: c.unidadeId, consulta: c.consulta, contexto: c.contexto ?? null } : null;
      },
      async encerrar({ grupoId, participanteId }) { conversas.delete(`${grupoId}|${participanteId}`); },
    }),
    politicas: Object.freeze({
      async listar(organizacaoId) { return politicas.filter((p) => p.organizacaoId === organizacaoId); },
      async criar(p, { criadaPor }) {
        if (politicas.some((x) => !x.revogadaEm && x.operacao === p.operacao && x.organizacaoId === p.organizacaoId && (x.unidadeId ?? null) === (p.unidadeId ?? null))) throw Object.assign(new Error("política ativa já existe"), { codigo: "POLITICA_ATIVA_EXISTE" });
        const id = gerarId(); politicas.push({ ...p, unidadeId: p.unidadeId ?? null, vigenteAte: p.vigenteAte ?? null, id, criadaPor, revogadaEm: null }); return id;
      },
      async revogar({ id, organizacaoId, por }) {
        const i = politicas.findIndex((x) => x.id === id && x.organizacaoId === organizacaoId && !x.revogadaEm);
        if (i < 0) return false; politicas[i] = { ...politicas[i], revogadaEm: relogio().toISOString(), revogadaPor: por }; return true;
      },
    }),
    operacoes: Object.freeze({
      async reservar(o) {
        const ex = [...operacoes.values()].find((x) => x.chave === o.chave);
        if (ex) return { operacao: ex, nova: false };
        const op = Object.freeze({ ...o, id: gerarId(), estado: "EXECUTANDO", resultado: null, motivo: null, criadaEm: relogio().toISOString(), revertidaPor: null, revertidaEm: null, justificativaReversao: null });
        operacoes.set(op.id, op); return { operacao: op, nova: true };
      },
      async concluir(id, resultado) { const o = operacoes.get(id); if (o?.estado !== "EXECUTANDO") return null; const n = Object.freeze({ ...o, estado: "EXECUTADA", resultado }); operacoes.set(id, n); return n; },
      async falhar(id, motivo) { const o = operacoes.get(id); if (o?.estado !== "EXECUTANDO") return null; const n = Object.freeze({ ...o, estado: "FALHOU", motivo }); operacoes.set(id, n); return n; },
      async reverter(id, escopo, { por, justificativa, resultado }) {
        const o = operacoes.get(id);
        if (!o || o.estado !== "EXECUTADA" || o.organizacaoId !== escopo.organizacaoId || o.unidadeId !== escopo.unidadeId) return null;
        const n = Object.freeze({ ...o, estado: "REVERTIDA", revertidaPor: por, revertidaEm: relogio().toISOString(), justificativaReversao: justificativa, resultado: { ...o.resultado, reversao: resultado ?? {} } });
        operacoes.set(id, n); return n;
      },
      async obter(id, escopo) { const o = operacoes.get(id); return o && o.organizacaoId === escopo.organizacaoId && o.unidadeId === escopo.unidadeId ? o : null; },
      async listar(escopo) { return [...operacoes.values()].filter((o) => o.organizacaoId === escopo.organizacaoId && o.unidadeId === escopo.unidadeId).reverse(); },
    }),
    // Agente 2 — Frente D: notas recebidas dos entregadores, envios da rotina (chave única) e automações com pausa.
    notasEntregador: Object.freeze({
      async registrar(n) {
        const k = `${n.unidadeId}|${n.entregador}|${n.semanaInicio}|${n.sha256}`;
        if (notas.has(k)) return { nota: notas.get(k), nova: false };
        const nota = { id: randomUUID(), ...n, estado: "PENDENTE_ANEXO", motivo: null, documentoId: null, situacaoDocumental: null, tentativas: 0, proximaTentativaEm: null, ultimoErro: null, criadaEm: relogio().toISOString() };
        notas.set(k, nota); return { nota: Object.freeze({ ...nota }), nova: true };
      },
      /** 30/11: a nota ANEXADA foi substituída por outra (histórico preservado; atômico e idempotente: só vale se ainda estiver ANEXADA). */
      async substituir(id, porId) { const n = [...notas.values()].find((x) => x.id === id); if (!n || n.estado !== "ANEXADA") return false; Object.assign(n, { estado: "RECUSADA", motivo: `SUBSTITUIDA_POR:${porId}`.slice(0, 120) }); return true; },
      async concluir(id, { estado, motivo = null, documentoId = null, situacaoDocumental = null }) {
        const n = [...notas.values()].find((x) => x.id === id); if (!n || n.estado !== "PENDENTE_ANEXO") return false;
        Object.assign(n, { estado, motivo, documentoId, situacaoDocumental }); return true;
      },
      async marcarFalhaTecnica(id, { tentativas, proximaEm = null, erro = null }) {
        const n = [...notas.values()].find((x) => x.id === id); if (!n || !["PENDENTE_ANEXO", "FALHA_TECNICA_TEMPORARIA", "AGUARDANDO_REPROCESSAMENTO"].includes(n.estado)) return false;
        Object.assign(n, { estado: proximaEm ? "FALHA_TECNICA_TEMPORARIA" : "AGUARDANDO_REPROCESSAMENTO", tentativas, proximaTentativaEm: proximaEm, ultimoErro: erro ? String(erro).slice(0, 120) : null, motivo: null }); return true;
      },
      async reservarReprocessamento(id, { agora, forcar = false }) {
        const n = [...notas.values()].find((x) => x.id === id);
        if (!n || !["FALHA_TECNICA_TEMPORARIA", "AGUARDANDO_REPROCESSAMENTO"].includes(n.estado) || !(forcar || (n.proximaTentativaEm && Date.parse(n.proximaTentativaEm) <= agora.getTime()))) return false;
        Object.assign(n, { estado: "PENDENTE_ANEXO", proximaTentativaEm: null }); return true;
      },
      async recuperaveis(escopo) { return [...notas.values()].filter((n) => n.organizacaoId === escopo.organizacaoId && n.unidadeId === escopo.unidadeId && ["FALHA_TECNICA_TEMPORARIA", "AGUARDANDO_REPROCESSAMENTO"].includes(n.estado)).map((n) => Object.freeze({ ...n })); },
      async registrarLeitura(id, { leitura, conferencia }) { const n = [...notas.values()].find((x) => x.id === id); if (n) Object.assign(n, { leitura, conferencia }); },
      async porChave({ unidadeId, entregador, chaveAcesso, sha256 }) { const n = chaveAcesso ? [...notas.values()].find((x) => x.unidadeId === unidadeId && x.entregador === entregador && x.sha256 !== sha256 && ["PENDENTE_ANEXO", "ANEXADA", "FALHA_TECNICA_TEMPORARIA", "AGUARDANDO_REPROCESSAMENTO"].includes(x.estado) && x.leitura?.chaveAcesso === chaveAcesso) : null; return n ? { id: n.id, semanaInicio: n.semanaInicio, estado: n.estado } : null; },
      async listar(escopo) { return [...notas.values()].filter((n) => n.organizacaoId === escopo.organizacaoId && n.unidadeId === escopo.unidadeId).map((n) => Object.freeze({ ...n })).reverse(); },
    }),
    entregadores: Object.freeze({
      async cadastrar(e) {
        if (cadastrados.some((x) => x.ativo && x.unidadeId === e.unidadeId && (x.chave === e.chave || x.telefoneE164 === e.telefoneE164))) return { conflito: true };
        const id = randomUUID(); cadastrados.push({ id, ...e, observacoes: e.observacoes ?? null, ativo: true, criadoEm: relogio().toISOString(), revogadoEm: null, revogadoPor: null, motivoRevogacao: null }); return { id };
      },
      async revogar({ organizacaoId, unidadeId, chave, por = null, motivo = "DESATIVADO" }) {
        let n = 0; for (const x of cadastrados) if (x.ativo && x.organizacaoId === organizacaoId && x.unidadeId === unidadeId && x.chave === chave) { Object.assign(x, { ativo: false, revogadoEm: relogio().toISOString(), revogadoPor: por, motivoRevogacao: motivo }); n++; } return n;
      },
      async alterar({ organizacaoId, unidadeId, chave, por, mudancas }) {
        const v = cadastrados.find((x) => x.ativo && x.organizacaoId === organizacaoId && x.unidadeId === unidadeId && x.chave === chave);
        if (!v) return { naoEncontrado: true };
        const nova = { telefoneE164: mudancas.telefoneE164 ?? v.telefoneE164, privado: mudancas.privado ?? v.privado, nome: mudancas.nome !== undefined ? mudancas.nome : v.nome, observacoes: mudancas.observacoes !== undefined ? mudancas.observacoes : v.observacoes };
        if (nova.telefoneE164 === v.telefoneE164 && nova.nome === v.nome && nova.observacoes === v.observacoes) return { semMudanca: true };
        if (cadastrados.some((x) => x !== v && x.ativo && x.unidadeId === unidadeId && x.telefoneE164 === nova.telefoneE164)) return { conflito: true };
        const motivo = nova.telefoneE164 !== v.telefoneE164 ? "TROCA_DE_NUMERO" : "EDICAO";
        Object.assign(v, { ativo: false, revogadoEm: relogio().toISOString(), revogadoPor: por, motivoRevogacao: motivo });
        const id = randomUUID(); cadastrados.push({ id, organizacaoId, unidadeId, chave, ...nova, cadastradoPor: por, ativo: true, criadoEm: relogio().toISOString(), revogadoEm: null, revogadoPor: null, motivoRevogacao: null });
        return { id, motivo, anterior: `…${v.telefoneE164.slice(-4)}`, atual: `…${nova.telefoneE164.slice(-4)}` };
      },
      async reativar({ organizacaoId, unidadeId, chave, por }) {
        if (cadastrados.some((x) => x.ativo && x.unidadeId === unidadeId && x.chave === chave)) return { conflito: true };
        const u = cadastrados.filter((x) => x.organizacaoId === organizacaoId && x.unidadeId === unidadeId && x.chave === chave).at(-1);
        if (!u) return { naoEncontrado: true };
        if (cadastrados.some((x) => x.ativo && x.unidadeId === unidadeId && x.telefoneE164 === u.telefoneE164)) return { conflito: true };
        const id = randomUUID(); cadastrados.push({ ...u, id, cadastradoPor: por, ativo: true, criadoEm: relogio().toISOString(), revogadoEm: null, revogadoPor: null, motivoRevogacao: null });
        return { id, telefone: `…${u.telefoneE164.slice(-4)}` };
      },
      async listar(escopo) {
        return cadastrados.filter((x) => x.organizacaoId === escopo.organizacaoId && x.unidadeId === escopo.unidadeId).map((x) => ({ id: x.id, chave: x.chave, telefone: `…${x.telefoneE164.slice(-4)}`, nome: x.nome ?? null,
          observacoes: x.observacoes ?? null, ativo: x.ativo, criadoEm: x.criadoEm, cadastradoPor: x.cadastradoPor ?? null, verificadoEm: null, revogadoEm: x.revogadoEm, revogadoPor: x.revogadoPor ?? null, motivoRevogacao: x.motivoRevogacao ?? null })).reverse();
      },
    }),
    // 27/11 - notificacoes de pagamento (mesmo contrato do Postgres: evento por chave unica; item por fato em UM evento so).
    pagamentos: Object.freeze({
      async marco({ unidadeId, em = null }) { if (marcos.has(unidadeId)) return { marcoEm: marcos.get(unidadeId), novo: false }; const m = em ?? relogio().toISOString(); marcos.set(unidadeId, m); return { marcoEm: m, novo: true }; },
      async avancarMarco(unidadeId, em = null) { if (marcos.has(unidadeId)) marcos.set(unidadeId, em ?? relogio().toISOString()); },
      async itensRegistrados(unidadeId, liquidacaoIds) { return new Set([...itensNotificacao.keys()].filter((k) => liquidacaoIds.includes(k.split("|")[0]))); },
      async registrar({ chave: ch, organizacaoId, unidadeId, entregador, destino, tipo, estado = "PENDENTE", eventoPaiId = null, dados, itens = [] }) {
        const existente = [...notificacoes.values()].find((n) => n.chave === ch);
        if (existente) return { evento: structuredClone(existente), novo: false };
        if (itens.some((i) => itensNotificacao.has(`${i.liquidacaoId}|${i.fato}`))) return { evento: null, novo: false };
        const agora = relogio().toISOString();
        const evento = { id: randomUUID(), chave: ch, organizacaoId, unidadeId, entregador, destino, tipo, estado, eventoPaiId, dados: structuredClone(dados), respostaId: null, tentativasEnvio: 0, reenvios: 0, ultimoErro: null, enviadoEm: null, criadoEm: agora, atualizadoEm: agora };
        notificacoes.set(evento.id, evento);
        for (const i of itens) itensNotificacao.set(`${i.liquidacaoId}|${i.fato}`, evento.id);
        return { evento: structuredClone(evento), novo: true };
      },
      async obter(id, escopo) { const n = notificacoes.get(id); return n && n.organizacaoId === escopo.organizacaoId && n.unidadeId === escopo.unidadeId ? structuredClone(n) : null; },
      async listar(escopo, { limite = 200, entregador = null } = {}) {
        return [...notificacoes.values()].filter((n) => n.organizacaoId === escopo.organizacaoId && n.unidadeId === escopo.unidadeId && (!entregador || n.entregador === entregador)).reverse().slice(0, Math.min(limite, 500)).map((n) => structuredClone(n));
      },
      async emAndamento(unidadeId) { return [...notificacoes.values()].filter((n) => n.unidadeId === unidadeId && ["PENDENTE", "AGUARDANDO_ENTREGADOR", "ENFILEIRADO"].includes(n.estado)).map((n) => structuredClone(n)); },
      async atualizar(id, { de, estado, respostaId, ultimoErro, enviadoEm, tentativasEnvio, reenvios }) {
        const n = notificacoes.get(id);
        if (!n || !de.includes(n.estado)) return null;
        Object.assign(n, { estado: estado ?? n.estado, respostaId: respostaId ?? n.respostaId, ultimoErro: ultimoErro ?? null, enviadoEm: estado && estado !== "ENVIADO" ? null : enviadoEm ?? n.enviadoEm, tentativasEnvio: tentativasEnvio ?? n.tentativasEnvio, reenvios: reenvios ?? n.reenvios, atualizadoEm: relogio().toISOString() });
        return structuredClone(n);
      },
      async filhos(paiId) { return [...notificacoes.values()].filter((n) => n.eventoPaiId === paiId).map((n) => structuredClone(n)); },
      /** 28/11: notificações de pagamento que comunicaram a BAIXA desta liquidação (para o estorno saber o que o entregador recebeu). */
      async daLiquidacao(unidadeId, liquidacaoId) { const id = itensNotificacao.get(`${liquidacaoId}|BAIXA`); const n = id ? notificacoes.get(id) : null; return n && n.unidadeId === unidadeId ? [structuredClone(n)] : []; },
    }),
    metricas: Object.freeze({
      async registrar({ dia, unidadeId, via, intencao, chamadasIa = 0, tokensEntrada = 0, tokensSaida = 0 }) {
        const k = `${dia}|${unidadeId}|${via}|${intencao}`; const m = metricasAtendimento.get(k) ?? { dia, via, intencao, unidadeId, respostas: 0, chamadasIa: 0, tokensEntrada: 0, tokensSaida: 0 };
        metricasAtendimento.set(k, { ...m, respostas: m.respostas + 1, chamadasIa: m.chamadasIa + chamadasIa, tokensEntrada: m.tokensEntrada + tokensEntrada, tokensSaida: m.tokensSaida + tokensSaida });
      },
      async resumo({ unidadeId, desde }) {
        const por = new Map();
        for (const m of metricasAtendimento.values()) {
          if (m.unidadeId !== unidadeId || m.dia < desde) continue;
          const k = `${m.via}|${m.intencao}`; const a = por.get(k) ?? { via: m.via, intencao: m.intencao, respostas: 0, chamadasIa: 0, tokensEntrada: 0, tokensSaida: 0 };
          por.set(k, { ...a, respostas: a.respostas + m.respostas, chamadasIa: a.chamadasIa + m.chamadasIa, tokensEntrada: a.tokensEntrada + m.tokensEntrada, tokensSaida: a.tokensSaida + m.tokensSaida });
        }
        return [...por.values()].sort((x, y) => `${x.via}${x.intencao}`.localeCompare(`${y.via}${y.intencao}`));
      },
    }),
    enviosEntregador: Object.freeze({
      async registrar(e) { if (envios.has(e.chave)) return false; envios.set(e.chave, Object.freeze({ ...e, criadoEm: relogio().toISOString() })); return true; },
      async listar(escopo) { return [...envios.values()].filter((e) => e.organizacaoId === escopo.organizacaoId && e.unidadeId === escopo.unidadeId).reverse(); },
      async vincularResposta(chave, respostaId) { const e = envios.get(chave); if (!e || e.respostaId) return false; envios.set(chave, Object.freeze({ ...e, respostaId })); return true; },
    }),
    automacoes: Object.freeze({
      async obter(nome, unidadeId) { const x = automacoes.get(`${nome}|${unidadeId}`); return x ? Object.freeze({ ...x }) : null; },
      async listar(escopo) { return [...automacoes.values()].filter((x) => x.organizacaoId === escopo.organizacaoId && x.unidadeId === escopo.unidadeId).map((x) => Object.freeze({ ...x })); },
      async definir({ nome, organizacaoId, unidadeId, ativa, horario = "09:00" }) {
        const k = `${nome}|${unidadeId}`; const atual = automacoes.get(k);
        automacoes.set(k, { nome, organizacaoId, unidadeId, ativa, horario, pausadaEm: atual?.pausadaEm ?? null, pausadaPor: atual?.pausadaPor ?? null, motivo: atual?.motivo ?? null, ultimaExecucao: atual?.ultimaExecucao ?? null });
        return Object.freeze({ ...automacoes.get(k) });
      },
      async pausar({ nome, unidadeId, por, motivo = null }) { const x = automacoes.get(`${nome}|${unidadeId}`); if (!x) return null; Object.assign(x, { pausadaEm: relogio().toISOString(), pausadaPor: por, motivo }); return Object.freeze({ ...x }); },
      async retomar({ nome, unidadeId }) { const x = automacoes.get(`${nome}|${unidadeId}`); if (!x) return null; Object.assign(x, { pausadaEm: null, pausadaPor: null, motivo: null }); return Object.freeze({ ...x }); },
      async marcarExecucao(nome, unidadeId, em) { const x = automacoes.get(`${nome}|${unidadeId}`); if (x) x.ultimaExecucao = em; },
    }),
    // 30/11: autorização individual de conferência + liberação (nasce sem nenhuma linha; ver dominio/autorizacaoLiberacao.js)
    autorizacoesLiberacao: (() => {
      const lista = new Map();
      const copia = (x) => (x ? Object.freeze({ ...x, notasSha256: [...x.notasSha256] }) : null);
      return Object.freeze({
        async criar(n) {
          const dup = [...lista.values()].find((x) => x.unidadeId === n.unidadeId && x.entregador === n.entregador && x.semanaInicio === n.semanaInicio && !x.revogadaEm && x.estado !== "CONSUMIDA");
          if (dup) return null;
          const x = { id: gerarId(), ...n, criadaEm: relogio().toISOString(), revogadaEm: null, revogadaPor: null, estado: "VIGENTE", resultado: null, consumidaEm: null };
          lista.set(x.id, x); return copia(x);
        },
        async obter(id) { return copia(lista.get(id)); },
        async listar(escopo) { return [...lista.values()].filter((x) => x.organizacaoId === escopo.organizacaoId && x.unidadeId === escopo.unidadeId).map(copia); },
        async revogar(id, por) { const x = lista.get(id); if (!x || x.revogadaEm || x.estado === "CONSUMIDA") return false; Object.assign(x, { revogadaEm: relogio().toISOString(), revogadaPor: por }); return true; },
        async reservar(id) { const x = lista.get(id); if (!x || x.revogadaEm || x.estado !== "VIGENTE") return false; Object.assign(x, { estado: "EXECUTANDO", reservadaEm: relogio().toISOString() }); return true; },
        /** Registra a fase da execução (ex.: LIBERANDO) enquanto reservada: base da reconciliação após queda. */
        async registrarFase(id, fase) { const x = lista.get(id); if (!x || x.estado !== "EXECUTANDO") return false; x.resultado = { ...(x.resultado ?? {}), fase }; return true; },
        /** Autorizações presas em EXECUTANDO desde antes de `antesDe` (queda/reinício) voltam a VIGENTE; devolve os ids. */
        async recuperarPresas(antesDe) { const ids = []; for (const x of lista.values()) if (x.estado === "EXECUTANDO" && x.reservadaEm < antesDe) { x.estado = "VIGENTE"; ids.push(x.id); } return ids; },
        async devolver(id) { const x = lista.get(id); if (x?.estado === "EXECUTANDO") x.estado = "VIGENTE"; },
        async concluir(id, resultado) { const x = lista.get(id); if (!x || x.estado !== "EXECUTANDO") return false; Object.assign(x, { estado: "CONSUMIDA", resultado, consumidaEm: relogio().toISOString() }); return true; },
      });
    })(),
    membros: Object.freeze({
      async registrar({ grupoId, membros, verificadoEm = null }) { retratos.set(grupoId, { membros: [...membros], verificadoEm: verificadoEm ?? relogio().toISOString() }); },
      async obter(grupoId) { return retratos.get(grupoId) ?? null; },
    }),
    /** 26/11 — aviso diário (mesma regra do Postgres: uma linha por grupo + data + janela; reserva e mensagem juntas). */
    avisos: Object.freeze({
      async obter({ grupoId, data, janela }) { return avisosDiarios.get(`${grupoId}|${data}|${janela}`) ?? null; },
      async registrarEEnfileirar({ grupoId, data, janela, resumo, texto, validaAte = null }) {
        const k = `${grupoId}|${data}|${janela}`;
        if (avisosDiarios.has(k)) return { repetido: true, respostaId: null };
        const respostaId = `resposta-${saida.length + 1}`;
        saida.push({ id: respostaId, estado: "PENDENTE", criadaEm: relogio().toISOString(), grupoId, respostaA: null, texto, validaAte });
        avisosDiarios.set(k, { situacao: "ENVIADO", resumo: structuredClone(resumo ?? {}), respostaId, tentativas: 1 });
        return { repetido: false, respostaId };
      },
      // 01/12 — mesma regra do PostgreSQL: aviso cuja mensagem não saiu volta a FALHOU e é REFEITO com consulta nova.
      async invalidarNaoEntregues({ grupoId, data, agora = relogio() }) {
        const reabertas = [];
        for (const [k, v] of avisosDiarios) {
          const [g, d, j] = k.split("|");
          if (g !== grupoId || d !== data || v.situacao !== "ENVIADO") continue;
          const r = saida.find((x) => x.id === v.respostaId);
          if (r && (["EXPIRADA", "FALHOU", "SUPRIMIDA"].includes(r.estado) || (r.estado === "PENDENTE" && r.validaAte && Date.parse(r.validaAte) <= agora.getTime()))) {
            avisosDiarios.set(k, { ...v, situacao: "FALHOU", respostaId: null }); reabertas.push(j);
          }
        }
        return reabertas;
      },
      async refazerEEnfileirar({ grupoId, data, janela, resumo, texto, validaAte = null }) {
        const k = `${grupoId}|${data}|${janela}`;
        const v = avisosDiarios.get(k);
        if (!v || v.situacao !== "FALHOU" || (v.tentativas ?? 1) >= 3) return { repetido: true, respostaId: null };
        const respostaId = `resposta-${saida.length + 1}`;
        saida.push({ id: respostaId, estado: "PENDENTE", criadaEm: relogio().toISOString(), grupoId, respostaA: null, texto, validaAte });
        avisosDiarios.set(k, { situacao: "ENVIADO", resumo: structuredClone(resumo ?? {}), respostaId, tentativas: (v.tentativas ?? 1) + 1 });
        return { repetido: false, respostaId };
      },
      async registrarSemMensagem({ grupoId, data, janela, resumo }) {
        const k = `${grupoId}|${data}|${janela}`;
        if (avisosDiarios.has(k)) return { repetido: true, respostaId: null };
        avisosDiarios.set(k, { situacao: "SEM_MENSAGEM", resumo: structuredClone(resumo ?? {}), respostaId: null });
        return { repetido: false, respostaId: null };
      },
    }),
    saida: Object.freeze({
      /** Caixa de saída SIMULADA: nada é enviado ao WhatsApp nesta execução. */
      async enfileirar(resposta) { const id = `resposta-${saida.length + 1}`; saida.push({ id, estado: "PENDENTE", criadaEm: relogio().toISOString(), ...resposta }); return id; },
      async marcarEnviada(id, providerMessageId) { const r = saida.find((x) => x.id === id); if (r) Object.assign(r, { estado: "ENVIADA", providerMessageId }); },
      async marcarFalhaDeEnvio(id, codigo, { final }) { const r = saida.find((x) => x.id === id); if (r) Object.assign(r, { estado: final ? "FALHOU" : "PENDENTE", ultimoErro: codigo }); },
      /** 28/11: cancela UMA resposta ainda PENDENTE (estorno antes do envio). Já reservada/enviada ⇒ false (segue o fluxo normal). */
      async cancelarPendente(id, motivo) { const r = saida.find((x) => x.id === id && x.estado === "PENDENTE"); if (!r) return false; Object.assign(r, { estado: "SUPRIMIDA", ultimoErro: `SUPRIMIDA:${motivo}` }); return true; },
      async situacoes(ids) { return new Map(saida.filter((r) => ids.includes(r.id)).map((r) => [r.id, { estado: r.estado, erro: r.ultimoErro ?? null }])); },
      async paraDestinoEntre(grupoId, de, ate) { return saida.filter((r) => r.grupoId === grupoId && r.criadaEm >= de && r.criadaEm <= ate).map((r) => r.id); },
      async listar() { return [...saida]; },
      async origemDaResposta({ providerMessageId, grupoId }) {
        if (!providerMessageId || providerMessageId === "SEM_ID") return null;
        const r = saida.find((x) => x.providerMessageId === providerMessageId && x.grupoId === grupoId);
        return r ? { eventoId: r.eventoId ?? null, respostaA: r.respostaA ?? null } : null;
      },
      async ehRespostaPropria(mensagemId) { return saida.some((r) => r.providerMessageId && r.providerMessageId === mensagemId); },
      /** 28/11 — mesma regra do PostgreSQL: uma cópia, uma vez, nunca de uma cópia. */
      async reenviarSemEntrega(providerMessageId) {
        const o = saida.find((r) => r.providerMessageId === providerMessageId && r.estado === "ENVIADA");
        if (!o) return { situacao: "IGNORADO", motivo: "MENSAGEM_NAO_ENCONTRADA" };
        if (String(o.texto).startsWith("Reenvio — a mensagem anterior não chegou aos celulares:")) return { situacao: "IGNORADO", motivo: "JA_E_REENVIO" };
        if (auditoria.some((x) => x.acao === "RESPOSTA_REENVIADA" && x.dados?.original === o.id)) return { situacao: "IGNORADO", motivo: "JA_REENVIADA" };
        const id = `resposta-${saida.length + 1}`;
        saida.push({ id, estado: "PENDENTE", criadaEm: relogio().toISOString(), grupoId: o.grupoId, respostaA: o.respostaA ?? null, eventoId: o.eventoId ?? null, texto: `Reenvio — a mensagem anterior não chegou aos celulares:\n${o.texto}` });
        auditoria.push(Object.freeze({ acao: "RESPOSTA_REENVIADA", atorTipo: "SISTEMA", atorRef: "gateway", alvo: "resposta", dados: { motivo: "SEM_ENTREGA_NOS_APARELHOS", original: o.id, nova: id, providerOriginal: providerMessageId } }));
        return { situacao: "REENFILEIRADA", respostaId: id };
      },
    }),
    aprovacoes: Object.freeze({
      async registrar(a) { aprovacoes.push(Object.freeze({ ...a })); },
      async listar(propostaId) { return aprovacoes.filter((a) => a.propostaId === propostaId); },
    }),
    auditoria: Object.freeze({
      async registrar(a) { auditoria.push(Object.freeze({ ...a })); },
      async listar() { return [...auditoria]; },
    }),
  });
}
