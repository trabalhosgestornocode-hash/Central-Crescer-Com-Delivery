// 01/12 — Frente B: falha TÉCNICA do cofre não é recusa (caso real 30/11: FV2_COFRE_INDISPONIVEL gravou RECUSADA nas duas empresas),
// recuperação automática e idempotente, notificações sem contradição e "liberado" ≠ "pago". Dados 100% sintéticos; nada sai de verdade.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarEntregadoresMova, AUTOMACAO } from "../../src/modules/mova-financeiro/aplicacao/entregadoresMova.js";
import { criarArmazenamentoMemoria } from "../../src/modules/mova-financeiro/infra/memoria.js";
import { ESTADO_LOGICO, MAX_TENTATIVAS, classificarFalhaDeAnexo, estadoLogico, podeComunicarLiberacao } from "../../src/modules/mova-financeiro/dominio/recuperacaoNota.js";
import { avaliarLiberacao, BLOQUEIO } from "../../src/modules/mova-financeiro/dominio/autorizacaoLiberacao.js";
import { mensagemDePagamento } from "../../src/modules/mova-financeiro/dominio/notificacaoPagamento.js";
import { base } from "./helpers/operacao.js";

const ORG = "eeeeeeee-0000-4000-8000-0000000000f1";
const ALFA = "eeeeeeee-0000-4000-8000-0000000000a1";
const GRUPO_ALFA = "120363000000000001@g.us";
const PRIV = "5585999990011@s.whatsapp.net";
const ENT = { organizacaoId: ORG, unidadeId: ALFA, chave: "ent-sint-1", telefoneE164: "+5585999990011", privado: PRIV, nome: "Entregador Sintético Um", ativo: true, ids: [] };
const CFG = Object.freeze({
  identidadeServico: { usuarioId: "eeeeeeee-0000-4000-8000-0000000000aa" },
  unidades: [{ organizacaoId: ORG, unidadeId: ALFA, nome: "Loja Alfa Sintética", empresa: "Empresa Alfa Sintética", documentos: ["11222333000181"] }],
  gruposAutorizados: [
    { grupoId: GRUPO_ALFA, unidades: [ALFA], privada: false, politicaResposta: "GRUPO_FINANCEIRO", participantes: [{ telefones: ["+5585999990001"] }] },
    { grupoId: PRIV, unidades: [ALFA], privada: true, entregador: { chave: ENT.chave, unidadeId: ALFA, nome: ENT.nome }, participantes: [] },
  ],
  entregadores: [ENT],
});
const F = { semanaInicio: "2026-11-23", semanaFim: "2026-11-29", prazoDaNota: "2026-12-01", vencimento: "2026-12-02", entregas: 30, valorCentavos: 45000,
  ajustesCentavos: 0, situacaoDocumental: "AGUARDANDO_NF", situacaoPagamento: "A_VENCER", duplicidade: null, entregador: { chave: ENT.chave, nome: ENT.nome } };
const NOTA = (x = {}) => base({ tipoDocumento: "NOTA_FISCAL", intencao: "OUTRA", valorCentavos: 45000, competencia: "2026-11", dataEmissao: "2026-11-30", favorecido: ENT.nome,
  pagador: "Empresa Alfa Sintética", documentoDestinatario: "11.222.333/0001-81", identificadorDocumento: "123", confianca: "ALTA", ...x });
const evento = (sha) => ({ eventoId: `ev-${sha}`, texto: "nota", tipo: "documento", midia: { mime: "application/pdf", referencia: "mova/evidencias/sint", sha256: sha.repeat(64) } });
const grupo = CFG.gruposAutorizados[1];
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
const erro = (codigo, extra = {}) => Object.assign(new Error(codigo), { codigo, ...extra });

function montar({ leitura = async () => NOTA(), fx = {} } = {}) {
  let agora = new Date("2026-12-01T13:00:00Z");
  const relogio = () => agora;
  const a = criarArmazenamentoMemoria({ relogio });
  const enviados = [];
  const armazenamento = { ...a, saida: { ...a.saida, async enfileirar(r) { enviados.push(r); return a.saida.enfileirar(r); } } };
  const fechamentos = [{ ...F, ...fx }];
  const porta = { async ler(nome, escopo, args) {
    if (nome === "detalharFechamentoDoEntregador") { const f = fechamentos.find((x) => x.semanaInicio === args.inicio && x.entregador.chave === args.entregador); if (!f) throw erro("FV2_NAO_ENCONTRADO"); return f; }
    if (nome === "consultarEntregador") return { fechamentos };
    if (nome === "consultarEntregadoresProprios") return { fechamentos };
    throw new Error(`leitura inesperada ${nome}`);
  } };
  const anexos = [];
  const estado = { falha: erro("FV2_COFRE_INDISPONIVEL", { codigoHttp: 503 }), evidencia: PDF };
  const operacional = { identidade: "svc", async pode() { return true; }, async chamar(acao, esc, args) {
    if (estado.falha) throw estado.falha;
    anexos.push({ acao, args }); return { documento: { id: `doc-${anexos.length}` }, situacaoDocumental: "NF_RECEBIDA" };
  } };
  const e = criarEntregadoresMova({ cfg: CFG, porta, armazenamento, extrator: { async extrair() { return leitura(); } }, operacional, obterEvidencia: async () => estado.evidencia, relogio });
  return { e, a, enviados, fechamentos, anexos, estado, avancar: (min) => { agora = new Date(agora.getTime() + min * 60000); }, privados: () => enviados.filter((m) => m.grupoId === PRIV) };
}
const notas = (s) => s.a.notasEntregador.listar({ organizacaoId: ORG, unidadeId: ALFA });
const textoRuim = /não pôde ser anexado|reenvie|envie novamente|nova nota|recusad/i;

test("R1 cofre indisponível: a nota NÃO é recusada; fica FALHA_TECNICA_TEMPORARIA e o entregador não é mandado reenviar", async () => {
  const s = montar();
  const r = await s.e.atender(evento("a"), grupo);
  assert.equal(r.motivo, "NOTA_EM_RECUPERACAO");
  assert.doesNotMatch(r.resposta, textoRuim);
  assert.match(r.resposta, /não precisa enviar de novo/);
  const [n] = await notas(s);
  assert.equal(n.estado, "FALHA_TECNICA_TEMPORARIA");
  assert.equal(n.tentativas, 1);
  assert.ok(n.proximaTentativaEm);
  assert.equal(estadoLogico(n), ESTADO_LOGICO.FALHA_TECNICA_TEMPORARIA);
  assert.equal(s.fechamentos[0].situacaoDocumental, "AGUARDANDO_NF");
});

test("R2 o entregador reenvia o mesmo arquivo durante a recuperação: mesma orientação, nada duplicado, sem mensagem contraditória", async () => {
  const s = montar();
  await s.e.atender(evento("a"), grupo);
  const r2 = await s.e.atender(evento("a"), grupo);
  assert.equal(r2.decisao, "DUPLICADO");
  assert.equal(r2.motivo, "NOTA_EM_RECUPERACAO");
  assert.doesNotMatch(r2.resposta, textoRuim);
  assert.equal((await notas(s)).length, 1);
});

test("R3 recuperação: só após o backoff; cofre de volta ⇒ anexa sozinha, uma única mensagem, idempotente (2ª passada não repete)", async () => {
  const s = montar();
  await s.e.atender(evento("a"), grupo);
  s.estado.falha = null;
  await s.e.reprocessarNotas({});
  assert.equal(s.anexos.length, 0, "antes do prazo do backoff nada é tentado");
  s.avancar(3);
  const r1 = await s.e.reprocessarNotas({});
  assert.equal(r1.notasRecuperadas, 1);
  assert.equal(s.anexos.length, 1);
  assert.equal((await notas(s))[0].estado, "ANEXADA");
  assert.equal(s.privados().length, 1);
  assert.match(s.privados()[0].texto, /não é a liberação do pagamento/);
  s.avancar(60);
  await s.e.reprocessarNotas({});
  assert.equal(s.anexos.length, 1, "idempotente: não anexa de novo");
  assert.equal(s.privados().length, 1, "idempotente: nenhuma mensagem repetida");
});

test("R4 cofre segue fora: respeita o backoff, esgota no limite, vira AGUARDANDO_REPROCESSAMENTO, avisa UMA vez e nunca pede reenvio", async () => {
  const s = montar();
  await s.e.atender(evento("a"), grupo);
  for (let i = 0; i < MAX_TENTATIVAS + 2; i += 1) { s.avancar(2000); await s.e.reprocessarNotas({}); }
  const [n] = await notas(s);
  assert.equal(n.estado, "AGUARDANDO_REPROCESSAMENTO");
  assert.equal(n.tentativas, MAX_TENTATIVAS);
  assert.equal(s.privados().length, 1);
  assert.match(s.privados()[0].texto, /problema nosso/);
  assert.doesNotMatch(s.privados()[0].texto, /pode reenviar|reenvie|envie novamente/i);
  s.estado.falha = null; // reprocessamento manual da equipe
  const r = await s.e.reprocessarNotas({ forcar: true });
  assert.equal(r.notasRecuperadas, 1);
  assert.equal((await notas(s))[0].estado, "ANEXADA");
});

test("R5 arquivo irrecuperável: único caso em que se pede o reenvio (uma vez)", async () => {
  const s = montar();
  await s.e.atender(evento("a"), grupo);
  s.estado.falha = null; s.estado.evidencia = null; s.avancar(3);
  await s.e.reprocessarNotas({}); s.avancar(3000); await s.e.reprocessarNotas({ forcar: true });
  assert.equal(s.privados().length, 1);
  assert.match(s.privados()[0].texto, /pode reenviar o PDF/);
});

test("R6 recusa DEFINITIVA continua sendo recusa (documento inválido): estado INVALIDO", async () => {
  const s = montar();
  s.estado.falha = erro("FV2_DOCUMENTO_INVALIDO", { codigoHttp: 422 });
  const r = await s.e.atender(evento("a"), grupo);
  assert.equal(r.motivo, "NOTA_RECUSADA_NO_FINANCEIRO");
  const [n] = await notas(s);
  assert.equal(n.estado, "RECUSADA");
  assert.equal(estadoLogico(n), ESTADO_LOGICO.INVALIDO);
  assert.equal(classificarFalhaDeAnexo(erro("FV2_COFRE_INDISPONIVEL")), "TECNICA");
  assert.equal(classificarFalhaDeAnexo(erro("X", { codigoHttp: 502 })), "TECNICA");
  assert.equal(estadoLogico({ estado: "RECUSADA", motivo: "COMPETENCIA_DIVERGENTE:2026-10!=2026-11" }), ESTADO_LOGICO.RECUSADA_POR_DIVERGENCIA);
});

test("R7 substituição de nota continua valendo: semana com nota anterior divergente aceita a substitutiva (não regride)", async () => {
  const s = montar({ leitura: async () => NOTA(), fx: { situacaoDocumental: "NF_APROVADA" } });
  s.estado.falha = null;
  const r = await s.e.atender(evento("b"), grupo);
  assert.notEqual(r.motivo, "NOTA_EM_RECUPERACAO");
  assert.ok(["BLOQUEADO", "EXECUTADO"].includes(r.decisao), "semana que não aguarda nota segue a regra de substitutiva já existente");
});

test("R8 cobrança nunca cobra a nota que o MOVA está recuperando (sem mensagem contraditória)", async () => {
  const s = montar();
  await s.e.atender(evento("a"), grupo);
  s.avancar(1); // terça-feira 02/12 08:00 (-03)
  const terca = new Date("2026-12-02T12:00:00Z");
  const e2 = criarEntregadoresMova({ cfg: CFG, porta: { async ler(n) { return n === "consultarEntregadoresProprios" ? { fechamentos: s.fechamentos } : { fechamentos: s.fechamentos }; } }, armazenamento: s.a, operacional: null, obterEvidencia: async () => PDF, relogio: () => terca });
  await s.a.automacoes.definir({ nome: AUTOMACAO.COBRANCA, organizacaoId: ORG, unidadeId: ALFA, ativa: true, horario: "00:00" });
  const antes = s.a.saida ? null : null; void antes;
  const enviadosAntes = s.enviados.length;
  await e2.rotina();
  assert.equal(s.enviados.filter((m) => m.grupoId === PRIV && /nota/i.test(m.texto) && /pend|aguard|envi/i.test(m.texto)).length, 0);
  assert.equal(s.enviados.length, enviadosAntes);
});

// ---------- liberado × pago ----------
async function comLiberacao(fx, { base: baseJa = true, notasExtras = [] } = {}) {
  const s = montar({ fx });
  await s.a.automacoes.definir({ nome: AUTOMACAO.AVISO_GRUPO, organizacaoId: ORG, unidadeId: ALFA, ativa: true, horario: "00:00" });
  if (baseJa) await s.a.automacoes.marcarExecucao(AUTOMACAO.AVISO_GRUPO, ALFA, "2026-11-30T00:00:00.000Z");
  for (const n of notasExtras) {
    const { nota } = await s.a.notasEntregador.registrar({ organizacaoId: ORG, unidadeId: ALFA, entregador: ENT.chave, semanaInicio: F.semanaInicio, sha256: n.sha.repeat(64), eventoId: "ev-x" });
    await s.a.notasEntregador.concluir(nota.id, { estado: "ANEXADA", documentoId: "d1", situacaoDocumental: "NF_APROVADA" });
    await s.a.notasEntregador.registrarLeitura(nota.id, { leitura: n.leitura, conferencia: "CONFERE" });
  }
  return s;
}
const liberacoes = (s) => s.privados().filter((m) => /LIBERADO/.test(m.texto));

test("R9 liberado ≠ pago: avisa a liberação (fonte: Financeiro) uma única vez, sem dizer que foi pago, só ao contato autorizado", async () => {
  const s = await comLiberacao({ situacaoDocumental: "LIBERADO_PAGAMENTO" });
  const r = {}; await s.e.rotina(); await s.e.rotina();
  assert.equal(liberacoes(s).length, 1);
  assert.match(liberacoes(s)[0].texto, /Liberado não é pago/);
  assert.doesNotMatch(liberacoes(s)[0].texto, /realizado com sucesso/);
  assert.ok(s.enviados.every((m) => m.grupoId === PRIV || m.grupoId === GRUPO_ALFA), "nenhum outro destinatário"); void r;
});

test("R10 o MOVA nunca comunica liberação que não ocorreu: aguardando/aprovada/paga/duplicada/1ª passada ⇒ nada ao entregador", async () => {
  for (const fx of [{ situacaoDocumental: "AGUARDANDO_NF" }, { situacaoDocumental: "NF_APROVADA" }, { situacaoDocumental: "LIBERADO_PAGAMENTO", situacaoPagamento: "PAGO" }, { situacaoDocumental: "LIBERADO_PAGAMENTO", duplicidade: { tipo: "X" } }]) {
    const s = await comLiberacao(fx); await s.e.rotina();
    assert.equal(liberacoes(s).length, 0, JSON.stringify(fx));
  }
  const s = await comLiberacao({ situacaoDocumental: "LIBERADO_PAGAMENTO" }, { base: false }); await s.e.rotina();
  assert.equal(liberacoes(s).length, 0, "1ª passada só marca a base (nada retroativo)");
});

test("R11 competência divergente nunca é comunicada como liberada; domínio de liberação automatizada também bloqueia", async () => {
  const leitura = { competencia: "2026-10", motivos: ["COMPETENCIA_DIVERGENTE"], valorCentavos: 45000 };
  const s = await comLiberacao({ situacaoDocumental: "LIBERADO_PAGAMENTO" }, { notasExtras: [{ sha: "c", leitura }] });
  await s.e.rotina();
  assert.equal(liberacoes(s).length, 0);
  assert.equal(podeComunicarLiberacao({ situacaoDocumental: "LIBERADO_PAGAMENTO" }, [{ estado: "ANEXADA", leitura }]), false);
  const aut = { entregador: ENT.chave, semanaInicio: F.semanaInicio, valorMaximoCentavos: 50000, validaAte: "2026-12-31T00:00:00Z", notasSha256: ["c".repeat(64)], estado: "VIGENTE" };
  const nota = { estado: "ANEXADA", semanaInicio: F.semanaInicio, sha256: "c".repeat(64), conferencia: "CONFERE", leitura, documentoId: "d1" };
  const fech = { ...F, situacaoDocumental: "NF_RECEBIDA", notaVigente: { documentoId: "d1", valorCentavos: 45000 } };
  const v = avaliarLiberacao({ autorizacao: aut, fechamento: fech, notas: [nota], agora: new Date("2026-12-01T00:00:00Z") });
  assert.ok(v.bloqueios.includes(BLOQUEIO.COMPETENCIA));
  const v2 = avaliarLiberacao({ autorizacao: aut, fechamento: fech, notas: [{ ...nota, leitura: { competencia: "2026-10", valorCentavos: 45000 } }], agora: new Date("2026-12-01T00:00:00Z") });
  assert.ok(v2.bloqueios.includes(BLOQUEIO.COMPETENCIA), "competência de outro mês bloqueia mesmo sem o motivo registrado");
});

test("R12 pagamento REALIZADO é outra mensagem (baixa real) e não confunde com a liberação", () => {
  const dados = { periodos: [{ semanaInicio: F.semanaInicio, semanaFim: F.semanaFim, entregas: 30, valorCentavos: 45000 }], entregas: 30, totalCentavos: 45000, saldoRestanteCentavos: 0, dataEfetiva: "2026-12-03", entregador: { nome: "Entregador" } };
  const m = mensagemDePagamento(dados, { empresa: "Empresa Alfa Sintética" });
  assert.match(m, /pagamento foi realizado com sucesso/);
  assert.doesNotMatch(m, /LIBERADO/);
});
