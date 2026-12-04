// Financeiro 3.0 (03/12/2026) — PERSISTÊNCIA da rotina do fechamento SAIPOS (migração 0032), no PostgreSQL isolado.
// Reinício do processo, deploy, falha na leitura, falha na gravação, imagens em momentos diferentes, mensagem repetida,
// processamento concorrente e imagem corrigida: nada se perde, nada se duplica (leitura, fechamento, envelope, sangria, confirmação).
// Tudo SINTÉTICO: nenhuma imagem, frente de caixa, valor ou pessoa real. Financeiro v2 em memória; MOVA no PostgreSQL real.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ROTINA, criarLeiturasFechamentoPostgres } from "../../src/modules/mova-financeiro/index.js";
import { ErroTransitorio } from "../../src/modules/mova-financeiro/gateway/fila.js";
import { JANELA_COMPLEMENTO_MS, consolidarSessao, prontaParaConfirmar } from "../../src/modules/financeiro-v2/dominio/fechamentoPorImagem.js";
import { AGORA, TODAS, ctx } from "../financeiro-v2/helpers/cenario.js";
import { ALFA, CONFIG, FIN, OPER, cenario, gw, t } from "./helpers/operacao.js";

const GRUPO_ACAI = "120363000000000377@g.us";
const config = {
  ...CONFIG,
  gruposAutorizados: [...CONFIG.gruposAutorizados, { grupoId: GRUPO_ACAI, unidades: [ALFA], acesso: "LISTA", politicaResposta: "GRUPO_FINANCEIRO", rotina: ROTINA.FECHAMENTO_SAIPOS_IMAGENS,
    participantes: [{ ids: [FIN], perfil: "FINANCEIRO" }, { ids: [OPER], perfil: "OPERACIONAL" }] }],
};
const REGRAS = { consolidarSessao, prontaParaConfirmar, janelaMs: JANELA_COMPLEMENTO_MS };
const SEM_DINHEIRO = { abertura: null, vendas: null, sangrias: null, reforcos: null, transferencias: null, esperado: null, contado: null, diferenca: null };
const PAG1 = { ehFechamentoSaipos: true, legivel: true, fechamentoConfirmado: false, camposIlegiveis: [], confianca: { geral: 97 },
  cabecalho: { idFrenteCaixa: "90000007", data: "14/10/2026", horaAbertura: "11:00", horaFechamento: null, observacaoAbertura: null, observacaoFechamento: null },
  dinheiro: { abertura: "106,00", vendas: "200,00", sangrias: "50,00", reforcos: "0,00", transferencias: "0,00", esperado: "256,00", contado: "256,00", diferenca: "0,00" },
  modalidades: [{ nome: "Crédito Visa", esperado: "100,00", informado: "100,00" }], totais: { esperado: null, informado: null, diferenca: null } };
const PAG2 = { ...PAG1, cabecalho: { ...PAG1.cabecalho, idFrenteCaixa: null, data: null, horaAbertura: null }, dinheiro: SEM_DINHEIRO,
  modalidades: [{ nome: "Pago Online", esperado: "30,00", informado: "30,00" }], totais: { esperado: "586,00", informado: "586,00", diferenca: "0,00" } };
const CORRIGIDA = { ...PAG1, dinheiro: { ...PAG1.dinheiro, contado: "266,00", diferenca: "10,00" } };

/**
 * MOVA real (receptor → fila → motor → rotina) com o estado da rotina no PostgreSQL (padrão com banco). `falhas` injeta erros
 * TRANSITÓRIOS na leitura (IA) e na gravação (Financeiro) — a fila tenta de novo, como em produção.
 */
async function montar({ respostas = [], envio, falhas = {}, atrasoRegistroMs = 0 } = {}) {
  const fila = [...respostas];
  const chamadasIa = { n: 0 };
  let agora = new Date(AGORA);
  const s = await cenario({
    config,
    extras: ({ m }) => ({ fechamentoSaipos: {
      leitor: { ler: async () => {
        chamadasIa.n += 1;
        if (falhas.leitura > 0) { falhas.leitura -= 1; throw new ErroTransitorio("IA_INDISPONIVEL"); }
        return fila.shift() ?? { ehFechamentoSaipos: false };
      } },
      registrarFechamento: async (escopo, e) => {
        if (atrasoRegistroMs) await new Promise((r) => setTimeout(r, atrasoRegistroMs));
        if (falhas.gravacao > 0) { falhas.gravacao -= 1; throw new ErroTransitorio("FINANCEIRO_INDISPONIVEL"); }
        return m.nucleo.registrarFechamentoPorImagem(ctx(escopo.organizacaoId, escopo.unidadeId, TODAS), e);
      },
      regras: REGRAS, relogio: () => agora, ...(envio ? { envio } : {}),
    } }),
  });
  const cx = ctx(s.cfg.unidades.find((u) => u.unidadeId === ALFA).organizacaoId, ALFA, TODAS);
  await s.m.nucleo.configurarUnidade(cx, { nomeExibicao: "Loja Alfa", justificativa: "Teste sintético." });
  await s.m.nucleo.definirFundoFixo(cx, { valorCentavos: 10600, vigenteDesde: "2026-10-01", justificativa: "Fundo fixo sintético." });
  const sql = async (texto, p = []) => (await s.banco.pool.query(texto, p)).rows;
  const grupo = () => s.mova.cfg.gruposAutorizados.find((g) => g.grupoId === GRUPO_ACAI);
  return {
    s, cx, sql, grupo, chamadasIa,
    imagem: (n, { de = OPER, em = null } = {}) => ({ ...gw({ imagem: Buffer.from(`imagem-sintetica-persistencia-${n}`), grupo: GRUPO_ACAI, de }), ...(em ? { recebidoEm: em } : {}) }),
    avancar: (ms) => { agora = new Date(agora.getTime() + ms); },
    /** Nova tentativa da fila já vencida (o relógio do teste é fixo: o intervalo de espera vai para o passado). */
    tentarDeNovo: async () => { await s.banco.pool.query("update mova.fila set proxima_em = '2000-01-01' where estado = 'PENDENTE'"); await s.mova.receptor.trabalhar(); },
    registros: async (tipo) => s.m.nucleo.consultarRegistros(cx, { tipo }),
    respostas: () => sql("select estado, categoria, texto from mova.resposta where grupo_jid = $1 order by seq", [GRUPO_ACAI]),
    sessao: () => s.mova.fechamentoSaipos && criarLeiturasFechamentoPostgres({ pool: s.banco.pool }).sessao({ grupoId: GRUPO_ACAI, data: "2026-10-14", caixa: "90000007" }),
    versoes: () => criarLeiturasFechamentoPostgres({ pool: s.banco.pool }).versoes({ grupoId: GRUPO_ACAI, data: "2026-10-14", caixa: "90000007" }),
  };
}

/** O banco de teste aplica as migrações direto (sem o registro do pacote de produção): registra a 0032 e roda a reversão REAL. */
async function reverter0032(u) {
  await u.s.banco.pool.query("create table if not exists mova.mova_migracao (nome text primary key, sha256 text not null, aplicada_em timestamptz not null default now())");
  await u.s.banco.pool.query("insert into mova.mova_migracao (nome, sha256) values ('0032_mova_fechamento_saipos_persistente.sql', 'teste') on conflict do nothing");
  await u.s.banco.pool.query(readFileSync(new URL("../../../database/mova-financeiro/recuperacao/reverter-0032.sql", import.meta.url), "utf8"));
}

t("FP-1 reinício do processo (e deploy) entre duas imagens: a 2ª complementa a 1ª lida ANTES do reinício; a confirmação sai uma vez só", async () => {
  const u = await montar({ respostas: [PAG1, PAG2] });
  await u.s.enviar(u.imagem(1));
  u.s.reiniciar(); // processo novo: nada em memória sobrevive — só o PostgreSQL
  await u.s.enviar(u.imagem(2));
  assert.equal((await u.s.ultima()).motivo, "ROTINA_IMAGEM_COMPLEMENTAR_REGISTRADA", "a janela de complemento veio do banco");
  const [f] = await u.registros("FECHAMENTO_CAIXA");
  assert.equal(f.dados.extraido.mensagens.length, 2);
  u.avancar(JANELA_COMPLEMENTO_MS + 1000);
  u.s.reiniciar();
  assert.equal((await u.s.mova.fechamentoSaipos.consolidar(u.grupo())).length, 1);
  u.s.reiniciar(); // deploy logo depois da confirmação
  assert.deepEqual(await u.s.mova.fechamentoSaipos.consolidar(u.grupo()), [], "versão já confirmada (registrado no banco): não repete");
  const r = await u.respostas();
  assert.deepEqual(r.map((x) => [x.estado, x.categoria]), [["SUPRIMIDA", "ACOMPANHAMENTO"]], "modo observação (padrão): registrada, nunca enviada ao grupo");
  const sessao = await u.sessao();
  assert.deepEqual([sessao.leituras, sessao.versaoRegistrada, sessao.versaoRespondida, sessao.estado], [2, 2, 2, "REGISTRADA"]);
  assert.ok(sessao.fechamentoId && sessao.envelopeId && sessao.sangriaId, "vínculos com fechamento, envelope e sangria guardados");
  const v = await u.versoes();
  assert.deepEqual(v.map((x) => [x.versao, x.eventos.length, x.confirmacao]), [[1, 1, null], [2, 2, "OBSERVACAO"]], "histórico das versões");
  const l = await u.sql("select complemento_de is not null as compl, evidencia_sha256 = hash_imagem as evid from mova.fechamento_leitura order by recebido_em, criada_em");
  assert.deepEqual(l.map((x) => [x.compl, x.evid]), [[false, true], [true, true]], "imagem privada referenciada em mova.evidencia; complemento ligado à 1ª");
});

t("FP-2 mensagem repetida (mesmo id) e a mesma imagem em outra mensagem: uma leitura, nenhum registro a mais, IA chamada uma vez", async () => {
  const u = await montar({ respostas: [PAG1, PAG1] });
  const img = u.imagem(1);
  await u.s.enviar(img);
  assert.deepEqual(await u.s.enviar(img), { status: "DUPLICADO", motivo: "EVENTO_JA_RECEBIDO" });
  await u.s.enviar({ ...img, mensagemId: "OUTRA-MSG-MESMA-IMG", eventoId: "bly:OUTRA-MSG-MESMA-IMG" });
  assert.equal((await u.s.ultima()).decisao, "DUPLICADO");
  assert.equal(u.chamadasIa.n, 1, "a imagem repetida nem chega a ser lida");
  assert.equal((await u.sql("select count(*)::int n from mova.fechamento_leitura"))[0].n, 1);
  assert.equal((await u.registros("FECHAMENTO_CAIXA")).length, 1);
  assert.equal((await u.registros("ENVELOPE_CAIXA")).length, 1);
  assert.equal((await u.registros("SANGRIA_CAIXA")).length, 1);
});

t("FP-3 falha na LEITURA (IA fora): nada é guardado; a fila tenta de novo e a imagem é lida e registrada uma vez", async () => {
  const u = await montar({ respostas: [PAG1], falhas: { leitura: 1 } });
  await u.s.enviar(u.imagem(1));
  assert.equal((await u.sql("select count(*)::int n from mova.fechamento_leitura"))[0].n, 0, "nada guardado com a leitura falhando");
  assert.deepEqual((await u.sql("select estado, tentativas from mova.fila"))[0], { estado: "PENDENTE", tentativas: 1 });
  await u.tentarDeNovo();
  assert.equal((await u.sql("select estado from mova.fila"))[0].estado, "CONCLUIDO", JSON.stringify(await u.sql("select estado, tentativas, ultimo_erro, proxima_em > now() as futuro from mova.fila")));
  assert.equal(u.chamadasIa.n, 2);
  assert.equal((await u.registros("FECHAMENTO_CAIXA")).length, 1);
});

t("FP-4 falha na GRAVAÇÃO (Financeiro fora): a leitura fica guardada; a varredura grava depois SEM reler a imagem e só então confirma", async () => {
  const u = await montar({ respostas: [PAG1], falhas: { gravacao: 2 } });
  await u.s.enviar(u.imagem(1));
  assert.equal((await u.s.ultima()).motivo, "ROTINA_REGISTRO_RECUSADO:FINANCEIRO_INDISPONIVEL");
  let sessao = await u.sessao();
  assert.deepEqual([sessao.estado, sessao.tentativasRegistro, sessao.ultimoErro, sessao.versaoRegistrada], ["FALHA_REGISTRO", 1, "FINANCEIRO_INDISPONIVEL", 0]);
  u.avancar(JANELA_COMPLEMENTO_MS + 1000);
  u.s.reiniciar();
  assert.deepEqual(await u.s.mova.fechamentoSaipos.consolidar(u.grupo()), [], "gravação falhou de novo: NADA é confirmado no grupo");
  assert.equal((await u.respostas()).length, 0);
  const [e] = await u.s.mova.fechamentoSaipos.consolidar(u.grupo());
  assert.equal(e.versao, 1);
  sessao = await u.sessao();
  assert.deepEqual([sessao.estado, sessao.tentativasRegistro, sessao.ultimoErro, sessao.versaoRegistrada, sessao.versaoRespondida], ["REGISTRADA", 2, null, 1, 1]);
  assert.equal(u.chamadasIa.n, 1, "a imagem não foi lida de novo");
  assert.equal((await u.registros("FECHAMENTO_CAIXA")).length, 1);
  assert.equal((await u.respostas()).length, 1);
});

t("FP-5 queda DEPOIS de gravar no Financeiro e ANTES de marcar a versão: a nova tentativa retoma (REPETIDO), sem segundo fechamento/envelope/sangria", async () => {
  const u = await montar({ respostas: [PAG1] });
  const original = criarLeiturasFechamentoPostgres({ pool: u.s.banco.pool });
  let cair = true;
  const comQueda = { ...original, persistente: true,
    async registrarVersao(x) { if (cair) { cair = false; throw new ErroTransitorio("PROCESSO_CAIU"); } return original.registrarVersao(x); } };
  // rotina montada com o armazenamento que "cai" uma vez no meio (depois do Financeiro, antes de marcar a versão)
  const rot = (await import("../../src/modules/mova-financeiro/aplicacao/fechamentoSaipos.js")).criarRotinaFechamentoSaipos({
    cfg: u.s.mova.cfg, leitor: { ler: async () => PAG1 }, regras: REGRAS, armazenamento: comQueda, relogio: () => AGORA,
    registrarFechamento: (escopo, e) => u.s.m.nucleo.registrarFechamentoPorImagem(ctx(escopo.organizacaoId, escopo.unidadeId, TODAS), e),
  });
  const ev = u.imagem(1);
  const evento = { ...ev, midia: { mime: "image/jpeg", sha256: "a".repeat(64) } };
  await u.s.mova.armazenamento.eventos.registrar({ ...evento, provedor: "BAILEYS", tipo: "IMAGEM" });
  const r1 = await rot.atender(evento, u.grupo());
  assert.equal(r1.decisao, "BLOQUEADO", "caiu no meio");
  const r2 = await rot.atender(evento, u.grupo()); // a fila entrega de novo o MESMO evento
  assert.deepEqual([r2.decisao, r2.motivo], ["EXECUTADO", "ROTINA_IMAGEM_REGISTRADA"]);
  const [v] = await original.versoes({ grupoId: GRUPO_ACAI, data: "2026-10-14", caixa: "90000007" });
  assert.equal(v.efeito, "REPETIDO", "o Financeiro reconheceu a mesma composição");
  for (const tipo of ["FECHAMENTO_CAIXA", "ENVELOPE_CAIXA", "SANGRIA_CAIXA"]) assert.equal((await u.registros(tipo)).length, 1, tipo);
});

t("FP-6 imagens em momentos diferentes (horas depois, fora da janela) e imagem CORRIGIDA: mesma sessão, versão nova, fechamento atualizado, um envelope, uma confirmação por versão", async () => {
  const u = await montar({ respostas: [PAG1, CORRIGIDA] });
  await u.s.enviar(u.imagem(1));
  u.avancar(JANELA_COMPLEMENTO_MS + 1000);
  assert.equal((await u.s.mova.fechamentoSaipos.consolidar(u.grupo())).length, 1);
  u.s.reiniciar();
  u.avancar(3 * 60 * 60 * 1000);
  await u.s.enviar(u.imagem(2, { em: new Date(AGORA.getTime() + 3 * 60 * 60 * 1000).toISOString() }));
  const [f] = await u.registros("FECHAMENTO_CAIXA");
  assert.equal(f.dados.dinheiro.informadoCentavos, 26600, "a correção prevaleceu");
  assert.equal((await u.registros("FECHAMENTO_CAIXA")).length, 1);
  assert.equal((await u.registros("ENVELOPE_CAIXA")).length, 1, "um envelope por dia × frente");
  assert.equal((await u.registros("SANGRIA_CAIXA")).length, 1);
  u.avancar(JANELA_COMPLEMENTO_MS + 1000);
  assert.equal((await u.s.mova.fechamentoSaipos.consolidar(u.grupo())).length, 1, "versão 2 confirmada");
  assert.deepEqual(await u.s.mova.fechamentoSaipos.consolidar(u.grupo()), []);
  assert.equal((await u.respostas()).length, 2);
  assert.deepEqual((await u.versoes()).map((x) => [x.versao, x.efeito, x.confirmacao]), [[1, "CRIADO", "OBSERVACAO"], [2, "ATUALIZADO", "OBSERVACAO"]]);
});

t("FP-7 processamento CONCORRENTE: duas imagens da mesma sessão ao mesmo tempo gravam a composição completa; duas varreduras simultâneas confirmam uma vez", async () => {
  const u = await montar({ respostas: [PAG1, { ...PAG1, modalidades: [{ nome: "Pago Online", esperado: "30,00", informado: "30,00" }] }], atrasoRegistroMs: 40 });
  const a = u.imagem(1);
  const b = u.imagem(2);
  await Promise.all([u.s.mova.receptor.receber(a), u.s.mova.receptor.receber(b)]);
  const outro = u.s.mova; // dois processos sobre o mesmo banco (o atual e um novo)
  const novo = u.s.reiniciar();
  await Promise.all([outro.receptor.trabalhar(), novo.receptor.trabalhar()]);
  assert.equal((await u.sql("select count(*)::int n from mova.fila where estado = 'CONCLUIDO'"))[0].n, 2);
  const [f] = await u.registros("FECHAMENTO_CAIXA");
  assert.equal(f.dados.extraido.mensagens.length, 2, "a última gravação tem as DUAS imagens (nunca uma composição mais velha por cima)");
  assert.equal((await u.sessao()).versaoRegistrada, 2);
  u.avancar(JANELA_COMPLEMENTO_MS + 1000);
  const [r1, r2] = await Promise.all([outro.fechamentoSaipos.consolidar(u.grupo()), novo.fechamentoSaipos.consolidar(u.grupo())]);
  assert.equal(r1.length + r2.length, 1, "uma confirmação só");
  assert.equal((await u.respostas()).length, 1);
});

t("FP-8 modo GRUPO: a confirmação entra na caixa de saída do MOVA como PENDENTE (envio normal), uma vez", async () => {
  const u = await montar({ respostas: [PAG1], envio: "GRUPO" });
  await u.s.enviar(u.imagem(1));
  u.avancar(JANELA_COMPLEMENTO_MS + 1000);
  await u.s.mova.fechamentoSaipos.consolidar(u.grupo());
  await u.s.mova.fechamentoSaipos.consolidar(u.grupo());
  const r = await u.respostas();
  assert.deepEqual(r.map((x) => x.estado), ["PENDENTE"]);
  assert.match(r[0].texto, /Fechamento SAIPOS/);
});

t("FP-9 sem a 0032 (tabelas ausentes): a rotina NÃO lê nem registra — nunca roda só na memória", async () => {
  const u = await montar({ respostas: [PAG1] });
  await reverter0032(u);
  u.s.reiniciar();
  await u.s.enviar(u.imagem(1));
  assert.deepEqual([(await u.s.ultima()).decisao, (await u.s.ultima()).motivo], ["BLOQUEADO", "ROTINA_SEM_PERSISTENCIA"]);
  assert.equal(u.chamadasIa.n, 0);
  assert.equal((await u.registros("FECHAMENTO_CAIXA")).length, 0);
});

t("FP-10 reversão da 0032 com dados: tabelas renomeadas (preservadas), nada apagado; o banco recusa UPDATE/DELETE da leitura pelo app", async () => {
  const u = await montar({ respostas: [PAG1] });
  await u.s.enviar(u.imagem(1));
  const g = await u.sql(`select has_table_privilege('mova_app', 'mova.fechamento_leitura', 'UPDATE') as upd, has_table_privilege('mova_app', 'mova.fechamento_leitura', 'DELETE') as del,
                                has_table_privilege('mova_app', 'mova.fechamento_sessao', 'DELETE') as del_s`);
  assert.deepEqual(g[0], { upd: false, del: false, del_s: false });
  await reverter0032(u);
  assert.equal((await u.sql("select count(*)::int n from mova.fechamento_leitura_revertida_0032"))[0].n, 1);
  assert.equal((await u.sql("select count(*)::int n from mova.fechamento_sessao_revertida_0032"))[0].n, 1);
  assert.equal((await u.sql("select count(*)::int n from mova.mova_migracao where nome like '0032%'"))[0].n, 0);
});
