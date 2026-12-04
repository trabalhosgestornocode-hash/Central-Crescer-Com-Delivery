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

/** Armazenamento das leituras (memória). Em PostgreSQL exige tabela própria no schema `mova` (pendente de migração autorizada). */
export function criarLeiturasFechamentoMemoria() {
  const leituras = [];
  const respostas = new Map();
  return Object.freeze({
    async jaVisto({ grupoId, mensagemId, hashImagem }) { return leituras.some((l) => l.grupoId === grupoId && (l.mensagemId === mensagemId || (hashImagem && l.hashImagem === hashImagem))); },
    async guardar(l) { leituras.push(structuredClone(l)); },
    async daSessao({ grupoId, data, caixa }) { return leituras.filter((l) => l.grupoId === grupoId && l.data === data && l.caixa === caixa && l.leitura).map((l) => structuredClone(l)); },
    async ultimaDoParticipante({ grupoId, participanteId, desde }) { return [...leituras].reverse().find((l) => l.grupoId === grupoId && l.participanteId === participanteId && l.data && l.caixa && l.recebidoEm >= desde) ?? null; },
    async sessoesAbertas({ grupoId }) { return [...new Map(leituras.filter((l) => l.grupoId === grupoId && l.data && l.caixa).map((l) => [`${l.data}|${l.caixa}`, { data: l.data, caixa: l.caixa }])).values()]; },
    async ultimaVersaoRespondida({ grupoId, chave }) { return respostas.get(`${grupoId}|${chave}`) ?? null; },
    async marcarRespondida({ grupoId, chave, versao }) { respostas.set(`${grupoId}|${chave}`, versao); },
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

/**
 * @param {{ cfg, leitor:{ler:Function}, registrarFechamento:(escopo, {leituras}) => Promise<object>, enviar:(grupoId, texto) => Promise<void>,
 *           regras:{consolidarSessao:Function, prontaParaConfirmar:Function, janelaMs:number},
 *           armazenamento?:object, relogio?:() => Date, registrar?:Function }} deps
 */
export function criarRotinaFechamentoSaipos({ cfg, leitor, registrarFechamento, enviar, regras, membros = null, armazenamento = criarLeiturasFechamentoMemoria(), relogio = () => new Date(), registrar = () => {} }) {
  if (!leitor?.ler || typeof registrarFechamento !== "function" || typeof enviar !== "function") throw new TypeError("rotina de fechamento SAIPOS: dependências ausentes");
  if (typeof regras?.consolidarSessao !== "function" || typeof regras?.prontaParaConfirmar !== "function" || !Number.isInteger(regras?.janelaMs)) throw new TypeError("rotina de fechamento SAIPOS: regras da sessão ausentes");
  const { consolidarSessao, prontaParaConfirmar, janelaMs: JANELA_COMPLEMENTO_MS } = regras;
  const a = armazenamento;
  const escopoDe = (grupo) => {
    const u = cfg.unidades.find((x) => x.unidadeId === grupo.unidades[0]);
    return { organizacaoId: u.organizacaoId, unidadeId: u.unidadeId, empresa: u.empresa ?? u.nome };
  };

  async function registrarSessao(grupo, { data, caixa }) {
    const guardadas = await a.daSessao({ grupoId: grupo.grupoId, data, caixa });
    const leituras = guardadas.map((l) => l.leitura).slice(-20);
    if (!leituras.length) return null;
    const escopo = escopoDe(grupo);
    return { registro: await registrarFechamento({ organizacaoId: escopo.organizacaoId, unidadeId: escopo.unidadeId }, { leituras }), leituras };
  }

  return Object.freeze({
    /** Uma mensagem do grupo da rotina. Nunca responde na hora: a resposta é a mensagem consolidada (consolidar). */
    async atender(evento, grupo) {
      const escopo = escopoDe(grupo);
      if (!evento.midia) return { decisao: DECISAO.IGNORADO, motivo: "ROTINA_SEM_IMAGEM", escopo };
      if (!IMAGENS.has(evento.midia.mime)) return { decisao: DECISAO.IGNORADO, motivo: "ROTINA_MIDIA_NAO_E_IMAGEM", escopo };
      const hashImagem = evento.midia.sha256 ?? null;
      if (await a.jaVisto({ grupoId: grupo.grupoId, mensagemId: evento.mensagemId, hashImagem })) return { decisao: DECISAO.DUPLICADO, motivo: "IMAGEM_REPETIDA", escopo };
      const recebidoEm = (evento.recebidoEm ? new Date(evento.recebidoEm) : relogio()).toISOString();
      const base = { grupoId: grupo.grupoId, mensagemId: evento.mensagemId, hashImagem, participanteId: evento.participanteId, recebidoEm };
      const saida = await leitor.ler({ midia: evento.midia });
      const r = leituraDaIa(saida, { mensagemId: evento.mensagemId, hashImagem: hashImagem ?? evento.mensagemId, recebidoEm, empresa: escopo.empresa });
      if (r.naoEFechamento) { await a.guardar({ ...base, situacao: "NAO_E_FECHAMENTO" }); return { decisao: DECISAO.IGNORADO, motivo: "ROTINA_IMAGEM_NAO_E_FECHAMENTO", escopo }; }
      if (r.incompleta || r.ilegivel) { await a.guardar({ ...base, situacao: "ILEGIVEL" }); registrar({ tipo: "MOVA_FECHAMENTO_IMAGEM_ILEGIVEL", grupo: mascarar(grupo.grupoId) }); return { decisao: DECISAO.FALHA_LEITURA, motivo: "ROTINA_IMAGEM_ILEGIVEL", escopo }; }
      let { leitura } = r;
      let complemento = false;
      if (r.semCabecalho) {
        // Imagem sem frente/data (ex.: 2ª página): complementa a sessão do MESMO participante recebida há pouco. Senão, fica incompleta.
        const desde = new Date(Date.parse(recebidoEm) - JANELA_COMPLEMENTO_MS).toISOString();
        const anterior = await a.ultimaDoParticipante({ grupoId: grupo.grupoId, participanteId: evento.participanteId, desde });
        if (!anterior) { await a.guardar({ ...base, situacao: "INCOMPLETA_SEM_CABECALHO", leituraParcial: leitura }); return { decisao: DECISAO.PEDIR_INFORMACAO, motivo: "ROTINA_IMAGEM_SEM_CABECALHO", escopo }; }
        leitura = { ...leitura, cabecalho: { ...leitura.cabecalho, idFrenteCaixa: leitura.cabecalho.idFrenteCaixa ?? anterior.caixa, data: leitura.cabecalho.data ?? anterior.data } };
        complemento = true;
      }
      await a.guardar({ ...base, situacao: "LIDA", data: leitura.cabecalho.data, caixa: leitura.cabecalho.idFrenteCaixa, leitura, complementoPorTempo: complemento, ilegiveis: r.ilegiveis });
      try {
        await registrarSessao(grupo, { data: leitura.cabecalho.data, caixa: leitura.cabecalho.idFrenteCaixa });
      } catch (e) {
        registrar({ tipo: "MOVA_FECHAMENTO_NAO_REGISTRADO", grupo: mascarar(grupo.grupoId), codigo: e?.codigo ?? null });
        return { decisao: DECISAO.BLOQUEADO, motivo: `ROTINA_REGISTRO_RECUSADO:${e?.codigo ?? "ERRO"}`, escopo };
      }
      return { decisao: DECISAO.EXECUTADO, motivo: complemento ? "ROTINA_IMAGEM_COMPLEMENTAR_REGISTRADA" : "ROTINA_IMAGEM_REGISTRADA", escopo };
    },

    /** Varredura (agendada): envia UMA mensagem por versão de cada sessão pronta. Nada pronto ⇒ nada enviado. */
    async consolidar(grupo) {
      const agora = relogio().toISOString();
      const enviadas = [];
      for (const s of await a.sessoesAbertas({ grupoId: grupo.grupoId })) {
        const guardadas = await a.daSessao({ grupoId: grupo.grupoId, ...s });
        if (!guardadas.length) continue;
        const { sessao, ignoradas } = consolidarSessao(guardadas.map((l) => l.leitura));
        const chave = `${s.data}|${s.caixa}`;
        const versaoAtual = sessao.mensagens.length;
        const ultima = await a.ultimaVersaoRespondida({ grupoId: grupo.grupoId, chave });
        const pronto = prontaParaConfirmar(sessao, { agora, versaoAtual, ultimaVersaoRespondida: ultima });
        if (!pronto.pronta) continue;
        const reg = await registrarSessao(grupo, s).catch(() => null);
        // Valores no grupo só com o retrato dos membros comprovando que todos são autorizados (mesma regra das consultas).
        const retrato = typeof membros?.obter === "function" ? await membros.obter(grupo.grupoId).catch(() => null) : null;
        const saida = decidirSaidaNoGrupo({ grupo, consulta: "FLUXO_DE_CAIXA", unidades: grupo.unidades, retrato, agora: relogio() });
        const texto = mensagemConsolidada({ sessao, registro: reg?.registro ?? null, ignoradas: ignoradas.length, comValores: saida.saida === "GRUPO" });
        await enviar(grupo.grupoId, texto);
        await a.marcarRespondida({ grupoId: grupo.grupoId, chave, versao: versaoAtual });
        enviadas.push({ chave, versao: versaoAtual, motivo: pronto.motivo, comValores: saida.saida === "GRUPO", politica: saida.motivo });
      }
      return enviadas;
    },
  });
}
