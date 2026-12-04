// Financeiro 3.0 — ROTINA DIÁRIA do fechamento SAIPOS por imagens (grupo do Açaí no Grau Saci). NASCE DESLIGADA:
//   · só existe quando `criarMova({ fechamentoSaipos })` recebe as dependências; em produção nada as injeta (exige autorização);
//   · só atende o grupo cadastrado com `rotina: "FECHAMENTO_SAIPOS_IMAGENS"` (uma unidade, política GRUPO_FINANCEIRO, lista de
//     participantes): o grupo de Contas a Pagar e os demais seguem o fluxo de sempre, intocados;
//   · a equipe NÃO muda a rotina nem usa comando: manda os prints como hoje. Texto, áudio e outros arquivos são ignorados em silêncio;
//   · cada imagem: deduplicação (mensagem e hash), leitura (IA só transcreve), agrupamento por frente de caixa e data (imagem sem
//     cabeçalho complementa a sessão do MESMO participante recebida nos 10 minutos anteriores — marcada como tal), registro
//     PRELIMINAR no Financeiro (fechamento, envelope "à conferir" e sangria com destino pendente — nunca despesa);
//   · UMA mensagem consolidada por versão da sessão, quando ela fecha as contas ou a janela de complemento termina.
// Regras da sessão (consolidação, prontidão, janela) vêm INJETADAS pela camada de integração: o MOVA não importa o Financeiro.
import { leituraDaIa } from "../ia/fechamentoSaipos.js";
import { ROTINA, mascarar } from "../dominio/configuracao.js";
import { decidirSaidaNoGrupo } from "../dominio/participantes.js";

export const ROTINA_FECHAMENTO_SAIPOS = ROTINA.FECHAMENTO_SAIPOS_IMAGENS;
// Mesmos códigos do motor (sem importá-lo: evita ciclo).
const DECISAO = Object.freeze({ IGNORADO: "IGNORADO", DUPLICADO: "DUPLICADO", FALHA_LEITURA: "FALHA_LEITURA", PEDIR_INFORMACAO: "PEDIR_INFORMACAO", BLOQUEADO: "BLOQUEADO", EXECUTADO: "EXECUTADO" });
const IMAGENS = new Set(["image/jpeg", "image/png", "image/webp"]);
const R = (c) => (Number.isInteger(c) ? `R$ ${(Math.abs(c) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "não legível");
const dataBR = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "data não legível");

/**
 * Armazenamento das leituras em MEMÓRIA — só para testes e demonstração. Em operação a rotina usa o PostgreSQL (migração 0032,
 * infra/fechamentoSaiposPostgres.js), com o MESMO contrato: leitura imutável por mensagem e por hash; sessão (grupo × data × frente)
 * com versões lida/registrada/respondida; histórico das versões; uma confirmação por versão.
 */
export function criarLeiturasFechamentoMemoria() {
  const leituras = [];
  const sessoes = new Map();
  const versoes = [];
  const chaveDe = (grupoId, data, caixa) => `${grupoId}|${data}|${caixa}`;
  const sessaoDe = (grupoId, data, caixa) => {
    const k = chaveDe(grupoId, data, caixa);
    if (!sessoes.has(k)) sessoes.set(k, { grupoId, data, caixa, leituras: 0, versaoRegistrada: 0, versaoRespondida: null, estado: "ABERTA", tentativasRegistro: 0, ultimoErro: null });
    return sessoes.get(k);
  };
  const filas = new Map(); // exclusão mútua por sessão (o PostgreSQL usa trava consultiva)
  return Object.freeze({
    persistente: false,
    async disponivel() { return true; },
    async buscar({ grupoId, mensagemId, hashImagem }) {
      const l = leituras.find((x) => x.grupoId === grupoId && x.mensagemId === mensagemId) ?? (hashImagem ? leituras.find((x) => x.grupoId === grupoId && x.hashImagem === hashImagem) : null);
      return l ? structuredClone(l) : null;
    },
    async guardar(l) {
      if (leituras.some((x) => x.grupoId === l.grupoId && (x.mensagemId === l.mensagemId || (l.hashImagem && x.hashImagem === l.hashImagem)))) return { nova: false };
      leituras.push(structuredClone(l));
      if (l.situacao === "LIDA") sessaoDe(l.grupoId, l.data, l.caixa).leituras += 1;
      return { nova: true };
    },
    async daSessao({ grupoId, data, caixa }) { return leituras.filter((l) => l.grupoId === grupoId && l.data === data && l.caixa === caixa && l.situacao === "LIDA").map((l) => structuredClone(l)); },
    async ultimaDoParticipante({ grupoId, participanteId, desde }) { return [...leituras].reverse().find((l) => l.grupoId === grupoId && l.participanteId === participanteId && l.situacao === "LIDA" && l.recebidoEm >= desde) ?? null; },
    async sessoesAbertas({ grupoId }) {
      return [...sessoes.values()].filter((s) => s.grupoId === grupoId && (s.versaoRespondida === null || s.versaoRespondida < s.leituras || s.versaoRegistrada < s.leituras))
        .map((s) => ({ data: s.data, caixa: s.caixa, pendenteRegistro: s.versaoRegistrada < s.leituras }));
    },
    async comSessao({ grupoId, data, caixa }, fn) {
      const k = chaveDe(grupoId, data, caixa);
      const antes = filas.get(k) ?? Promise.resolve();
      const agora = antes.then(() => fn(), () => fn());
      filas.set(k, agora.catch(() => {}));
      return agora;
    },
    async registrarVersao({ grupoId, data, caixa, versao, eventos, registro }) {
      const s = sessaoDe(grupoId, data, caixa);
      const v = versoes.find((x) => x.chave === chaveDe(grupoId, data, caixa) && x.versao === versao);
      if (v) for (const [k, x] of Object.entries(registro)) v[k] ??= x; // o efeito da primeira gravação fica
      else versoes.push({ chave: chaveDe(grupoId, data, caixa), versao, eventos: [...eventos], ...registro, registradaEm: new Date().toISOString() });
      Object.assign(s, { versaoRegistrada: Math.max(s.versaoRegistrada, versao), estado: registro.efeito === "FECHAMENTO_MANUAL_EXISTENTE" ? "MANUAL_EXISTENTE" : "REGISTRADA", ultimoErro: null });
    },
    async falhaRegistro({ grupoId, data, caixa, codigo }) {
      const s = sessaoDe(grupoId, data, caixa);
      Object.assign(s, { tentativasRegistro: s.tentativasRegistro + 1, ultimoErro: String(codigo).slice(0, 120), estado: s.versaoRegistrada < s.leituras ? "FALHA_REGISTRO" : s.estado });
    },
    async ultimaVersaoRespondida({ grupoId, data, caixa }) { return sessoes.get(chaveDe(grupoId, data, caixa))?.versaoRespondida ?? null; },
    /** Uma confirmação por versão: já respondida (mesma ou mais nova) ⇒ nada é enviado de novo. */
    async confirmarVersao({ grupoId, data, caixa, versao, texto, enviar }) {
      const s = sessaoDe(grupoId, data, caixa);
      if (s.versaoRespondida !== null && s.versaoRespondida >= versao) return { duplicada: true };
      await enviar(grupoId, texto);
      s.versaoRespondida = versao;
      const v = versoes.filter((x) => x.chave === chaveDe(grupoId, data, caixa)).at(-1);
      if (v) Object.assign(v, { confirmacao: "ENVIADA_DIRETO", confirmadaEm: new Date().toISOString() });
      return { duplicada: false, confirmacao: "ENVIADA_DIRETO" };
    },
    async sessao({ grupoId, data, caixa }) { const s = sessoes.get(chaveDe(grupoId, data, caixa)); return s ? structuredClone(s) : null; },
    async versoes({ grupoId, data, caixa }) { return versoes.filter((x) => x.chave === chaveDe(grupoId, data, caixa)).map((x) => structuredClone(x)); },
  });
}

/** Mensagem consolidada para o grupo: só números LIDOS; o que não foi lido aparece como "não legível" (nunca estimado). */
export function mensagemConsolidada({ sessao, registro, incompletas = 0, ignoradas = 0, comValores = true }) {
  const d = sessao.dinheiro;
  // Política do grupo sem comprovação dos membros: a mensagem sai SEM valores (só o que foi recebido e onde conferir).
  if (!comValores) return [`Fechamento SAIPOS recebido — frente ${sessao.cabecalho.idFrenteCaixa ?? "não legível"} — ${dataBR(sessao.cabecalho.data)}.`,
    `${sessao.mensagens.length} imagem(ns) lida(s)${ignoradas ? `, ${ignoradas} repetida(s)` : ""}. Os valores e a conferência estão no Financeiro (Caixa Físico).`].join(String.fromCharCode(10));
  const v = sessao.validacao;
  const falhas = (v.verificacoes ?? []).filter((x) => x.ok === false);
  const linhas = [
    `Fechamento SAIPOS — frente ${sessao.cabecalho.idFrenteCaixa ?? "não legível"} — ${dataBR(sessao.cabecalho.data)} (${sessao.situacaoSessao === "FECHAMENTO_CONFIRMADO" ? "caixa fechado" : "preliminar"})`,
    `Dinheiro: esperado ${R(d.esperadoCentavos)} · contado ${R(d.contadoCentavos)} · ${Number.isInteger(d.diferencaCentavos) ? (d.diferencaCentavos === 0 ? "confere" : `${d.diferencaCentavos > 0 ? "sobra" : "falta"} ${R(d.diferencaCentavos)}`) : "diferença não legível"}`,
    registro?.envelope ? `Envelope para conferência: ${R(registro.envelope.declaradoCentavos)} (contado − fundo fixo)` : "Envelope: não registrado (falta contagem ou fundo fixo).",
    Number.isInteger(d.sangriasCentavos) && d.sangriasCentavos > 0 ? `Sangrias: ${R(d.sangriasCentavos)} — destino a confirmar (não é despesa).` : null,
    // Parte da tela fora das imagens (homologação real 02/12): pede a imagem que falta, com o valor que não apareceu — sem inventar a linha.
    Number.isInteger(v.modalidadeNaoVisivelCentavos) || Number.isInteger(v.modalidadeNaoVisivelEsperadoCentavos)
      ? `Falta parte da tela: ${R(Math.abs(v.modalidadeNaoVisivelCentavos ?? v.modalidadeNaoVisivelEsperadoCentavos))} das formas de pagamento não aparece nas imagens. Envie o print da parte do meio da lista.`
      : falhas.length ? `Conferência das formas: ${falhas.length} diferença(s) para revisar.` : v.situacao === "COMPLETA" ? "Conferência das formas: tudo confere." : "Conferência das formas: faltam valores legíveis.",
    `Imagens: ${sessao.mensagens.length} lida(s)${ignoradas ? ` · ${ignoradas} repetida(s) ignorada(s)` : ""}${incompletas ? ` · ${incompletas} incompleta(s)` : ""}.`,
  ];
  return linhas.filter(Boolean).join("\n");
}

/** Ids dos registros do Financeiro criados/atualizados pela versão (vínculos guardados no histórico da sessão). */
function vinculosDoRegistro(registro) {
  const id = (x) => x?.id ?? x?.envelope?.id ?? x?.sangria?.id ?? null;
  return { efeito: registro?.situacao ?? null, fechamentoId: id(registro?.fechamento), envelopeId: id(registro?.envelope), sangriaId: id(registro?.sangria) };
}

/**
 * @param {{ cfg, leitor:{ler:Function}, registrarFechamento:(escopo, {leituras}) => Promise<object>, enviar?:(grupoId, texto) => Promise<void>,
 *           regras:{consolidarSessao:Function, prontaParaConfirmar:Function, janelaMs:number},
 *           armazenamento?:object, relogio?:() => Date, registrar?:Function }} deps
 * Em operação o `armazenamento` é o do PostgreSQL (0032): a confirmação vai para a caixa de saída do MOVA (ou fica SUPRIMIDA no
 * modo observação) e `enviar` não é usado. Em memória (testes), `enviar` entrega a confirmação.
 */
export function criarRotinaFechamentoSaipos({ cfg, leitor, registrarFechamento, enviar = null, regras, membros = null, armazenamento = criarLeiturasFechamentoMemoria(), relogio = () => new Date(), registrar = () => {} }) {
  if (!leitor?.ler || typeof registrarFechamento !== "function") throw new TypeError("rotina de fechamento SAIPOS: dependências ausentes");
  if (!armazenamento?.persistente && typeof enviar !== "function") throw new TypeError("rotina de fechamento SAIPOS: dependências ausentes");
  if (typeof regras?.consolidarSessao !== "function" || typeof regras?.prontaParaConfirmar !== "function" || !Number.isInteger(regras?.janelaMs)) throw new TypeError("rotina de fechamento SAIPOS: regras da sessão ausentes");
  const { consolidarSessao, prontaParaConfirmar, janelaMs: JANELA_COMPLEMENTO_MS } = regras;
  const a = armazenamento;
  const escopoDe = (grupo) => {
    const u = cfg.unidades.find((x) => x.unidadeId === grupo.unidades[0]);
    return { organizacaoId: u.organizacaoId, unidadeId: u.unidadeId, empresa: u.empresa ?? u.nome };
  };

  /**
   * Grava no Financeiro a composição ATUAL da sessão (todas as leituras guardadas), uma sessão por vez (trava por sessão: duas imagens
   * da mesma sessão processadas ao mesmo tempo nunca gravam uma composição mais velha por cima da mais nova). O registro do
   * Financeiro é idempotente (mesma composição ⇒ REPETIDO; envelope e sangria pela chave do dia × frente): repetir é seguro.
   */
  async function registrarSessao(grupo, { data, caixa }) {
    const escopo = escopoDe(grupo);
    return a.comSessao({ grupoId: grupo.grupoId, data, caixa }, async () => {
      const guardadas = await a.daSessao({ grupoId: grupo.grupoId, data, caixa });
      if (!guardadas.length) return null;
      const usadas = guardadas.slice(-20);
      let registro;
      try {
        registro = await registrarFechamento({ organizacaoId: escopo.organizacaoId, unidadeId: escopo.unidadeId }, { leituras: usadas.map((l) => l.leitura) });
      } catch (e) {
        await a.falhaRegistro({ grupoId: grupo.grupoId, data, caixa, codigo: e?.codigo ?? e?.code ?? "ERRO" }).catch(() => {});
        throw e;
      }
      await a.registrarVersao({ grupoId: grupo.grupoId, data, caixa, versao: guardadas.length, eventos: usadas.map((l) => l.eventoId ?? l.mensagemId), registro: vinculosDoRegistro(registro) });
      return { registro, guardadas };
    });
  }

  /** Mesma mensagem de novo (a fila tenta outra vez depois de uma falha): retoma do que já foi guardado — a imagem não é relida. */
  async function retomar(l, grupo, escopo) {
    if (l.situacao === "NAO_E_FECHAMENTO") return { decisao: DECISAO.IGNORADO, motivo: "ROTINA_IMAGEM_NAO_E_FECHAMENTO", escopo };
    if (l.situacao === "ILEGIVEL") return { decisao: DECISAO.FALHA_LEITURA, motivo: "ROTINA_IMAGEM_ILEGIVEL", escopo };
    if (l.situacao === "INCOMPLETA_SEM_CABECALHO") return { decisao: DECISAO.PEDIR_INFORMACAO, motivo: "ROTINA_IMAGEM_SEM_CABECALHO", escopo };
    return registrarLida(grupo, escopo, { data: l.data, caixa: l.caixa }, l.complementoDe ? "ROTINA_IMAGEM_COMPLEMENTAR_REGISTRADA" : "ROTINA_IMAGEM_REGISTRADA");
  }

  async function registrarLida(grupo, escopo, sessao, motivoOk) {
    try {
      await registrarSessao(grupo, sessao);
    } catch (e) {
      registrar({ tipo: "MOVA_FECHAMENTO_NAO_REGISTRADO", grupo: mascarar(grupo.grupoId), codigo: e?.codigo ?? null });
      // A leitura está guardada: a varredura (consolidar) tenta gravar de novo; nada é confirmado no grupo antes de gravar.
      return { decisao: DECISAO.BLOQUEADO, motivo: `ROTINA_REGISTRO_RECUSADO:${e?.codigo ?? "ERRO"}`, escopo };
    }
    return { decisao: DECISAO.EXECUTADO, motivo: motivoOk, escopo };
  }

  return Object.freeze({
    /** Uma mensagem do grupo da rotina. Nunca responde na hora: a resposta é a mensagem consolidada (consolidar). */
    async atender(evento, grupo) {
      const escopo = escopoDe(grupo);
      if (!evento.midia) return { decisao: DECISAO.IGNORADO, motivo: "ROTINA_SEM_IMAGEM", escopo };
      if (!IMAGENS.has(evento.midia.mime)) return { decisao: DECISAO.IGNORADO, motivo: "ROTINA_MIDIA_NAO_E_IMAGEM", escopo };
      // Sem o armazenamento persistente (0032 não aplicada): nada é lido nem registrado — a rotina nunca roda só na memória.
      if (!(await a.disponivel())) { registrar({ tipo: "MOVA_FECHAMENTO_SEM_PERSISTENCIA", grupo: mascarar(grupo.grupoId) }); return { decisao: DECISAO.BLOQUEADO, motivo: "ROTINA_SEM_PERSISTENCIA", escopo }; }
      const hashImagem = evento.midia.sha256 ?? null;
      const ja = await a.buscar({ grupoId: grupo.grupoId, mensagemId: evento.mensagemId, hashImagem });
      if (ja && ja.mensagemId !== evento.mensagemId) return { decisao: DECISAO.DUPLICADO, motivo: "IMAGEM_REPETIDA", escopo };
      if (ja) return retomar(ja, grupo, escopo);
      const recebidoEm = (evento.recebidoEm ? new Date(evento.recebidoEm) : relogio()).toISOString();
      const base = { grupoId: grupo.grupoId, organizacaoId: escopo.organizacaoId, unidadeId: escopo.unidadeId, eventoId: evento.eventoId ?? evento.mensagemId, mensagemId: evento.mensagemId, hashImagem, participanteId: evento.participanteId, recebidoEm };
      const saida = await leitor.ler({ midia: evento.midia }); // falha aqui ⇒ nada guardado; a fila tenta de novo
      const r = leituraDaIa(saida, { mensagemId: evento.mensagemId, hashImagem: hashImagem ?? evento.mensagemId, recebidoEm, empresa: escopo.empresa });
      // Duas entregas da mesma imagem ao mesmo tempo: o banco aceita UMA leitura; a outra vira repetida (ou retomada, se a mesma mensagem).
      const guardar = async (l) => {
        const g = await a.guardar(l);
        if (g.nova) return null;
        const outra = await a.buscar({ grupoId: grupo.grupoId, mensagemId: evento.mensagemId, hashImagem });
        return outra && outra.mensagemId !== evento.mensagemId ? { decisao: DECISAO.DUPLICADO, motivo: "IMAGEM_REPETIDA", escopo } : retomar(outra ?? l, grupo, escopo);
      };
      if (r.naoEFechamento) return (await guardar({ ...base, situacao: "NAO_E_FECHAMENTO" })) ?? { decisao: DECISAO.IGNORADO, motivo: "ROTINA_IMAGEM_NAO_E_FECHAMENTO", escopo };
      if (r.incompleta || r.ilegivel) {
        const d = await guardar({ ...base, situacao: "ILEGIVEL" });
        if (d) return d;
        registrar({ tipo: "MOVA_FECHAMENTO_IMAGEM_ILEGIVEL", grupo: mascarar(grupo.grupoId) });
        return { decisao: DECISAO.FALHA_LEITURA, motivo: "ROTINA_IMAGEM_ILEGIVEL", escopo };
      }
      let { leitura } = r;
      let complementoDe = null;
      if (r.semCabecalho) {
        // Imagem sem frente/data (ex.: 2ª página): complementa a sessão do MESMO participante recebida há pouco. Senão, fica incompleta.
        const desde = new Date(Date.parse(recebidoEm) - JANELA_COMPLEMENTO_MS).toISOString();
        const anterior = await a.ultimaDoParticipante({ grupoId: grupo.grupoId, participanteId: evento.participanteId, desde });
        if (!anterior) return (await guardar({ ...base, situacao: "INCOMPLETA_SEM_CABECALHO", leituraParcial: leitura })) ?? { decisao: DECISAO.PEDIR_INFORMACAO, motivo: "ROTINA_IMAGEM_SEM_CABECALHO", escopo };
        leitura = { ...leitura, cabecalho: { ...leitura.cabecalho, idFrenteCaixa: leitura.cabecalho.idFrenteCaixa ?? anterior.caixa, data: leitura.cabecalho.data ?? anterior.data } };
        complementoDe = anterior.eventoId ?? anterior.mensagemId;
      }
      const sessao = { data: leitura.cabecalho.data, caixa: leitura.cabecalho.idFrenteCaixa };
      const d = await guardar({ ...base, situacao: "LIDA", ...sessao, leitura, complementoDe, complementoPorTempo: Boolean(complementoDe), ilegiveis: r.ilegiveis ?? [] });
      if (d) return d;
      return registrarLida(grupo, escopo, sessao, complementoDe ? "ROTINA_IMAGEM_COMPLEMENTAR_REGISTRADA" : "ROTINA_IMAGEM_REGISTRADA");
    },

    /**
     * Varredura (agendada): (1) sessão com leitura ainda não gravada no Financeiro ⇒ grava de novo (retomada depois de falha);
     * (2) UMA confirmação por versão de cada sessão pronta — só depois de gravada. Nada pronto ⇒ nada enviado.
     */
    async consolidar(grupo) {
      const agora = relogio().toISOString();
      const enviadas = [];
      for (const s of await a.sessoesAbertas({ grupoId: grupo.grupoId })) {
        const guardadas = await a.daSessao({ grupoId: grupo.grupoId, ...s });
        if (!guardadas.length) continue;
        const { sessao, ignoradas } = consolidarSessao(guardadas.map((l) => l.leitura));
        const chave = `${s.data}|${s.caixa}`;
        const versaoAtual = sessao.mensagens.length;
        const ultima = await a.ultimaVersaoRespondida({ grupoId: grupo.grupoId, data: s.data, caixa: s.caixa, chave });
        const pronto = prontaParaConfirmar(sessao, { agora, versaoAtual, ultimaVersaoRespondida: ultima });
        if (!pronto.pronta && !s.pendenteRegistro) continue;
        let reg;
        try { reg = await registrarSessao(grupo, s); } catch (e) {
          registrar({ tipo: "MOVA_FECHAMENTO_NAO_REGISTRADO", grupo: mascarar(grupo.grupoId), codigo: e?.codigo ?? null });
          continue; // não confirma o que não foi gravado; a próxima varredura tenta de novo
        }
        if (!pronto.pronta) continue;
        // Valores no grupo só com o retrato dos membros comprovando que todos são autorizados (mesma regra das consultas).
        const retrato = typeof membros?.obter === "function" ? await membros.obter(grupo.grupoId).catch(() => null) : null;
        const saida = decidirSaidaNoGrupo({ grupo, consulta: "FLUXO_DE_CAIXA", unidades: grupo.unidades, retrato, agora: relogio() });
        const texto = mensagemConsolidada({ sessao, registro: reg?.registro ?? null, ignoradas: ignoradas.length, comValores: saida.saida === "GRUPO" });
        const escopo = escopoDe(grupo);
        const c = await a.confirmarVersao({ grupoId: grupo.grupoId, data: s.data, caixa: s.caixa, versao: versaoAtual, versaoRegistro: guardadas.length, texto, eventoId: guardadas.at(-1).eventoId ?? null,
          organizacaoId: escopo.organizacaoId, unidadeId: escopo.unidadeId, enviar });
        if (c.duplicada) continue;
        enviadas.push({ chave, versao: versaoAtual, motivo: pronto.motivo, comValores: saida.saida === "GRUPO", politica: saida.motivo, confirmacao: c.confirmacao });
      }
      return enviadas;
    },
  });
}
