// 30/11 — NFS-e do entregador com COMPETÊNCIA de outro mês (caso real: nota de outubro para pagamento de novembro).
// Dados 100% sintéticos. A nota errada NÃO é anexada, NÃO conta como recebida, NÃO libera nada; o entregador é avisado no privado;
// o aviso é auditado e idempotente; a nota correta enviada depois segue o fluxo normal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarEntregadoresMova, AUTOMACAO } from "../../src/modules/mova-financeiro/aplicacao/entregadoresMova.js";
import { criarArmazenamentoMemoria } from "../../src/modules/mova-financeiro/infra/memoria.js";
import { FRASE_NOTA_FISCAL, conferirNotaDoEntregador, mesPorExtenso } from "../../src/modules/mova-financeiro/dominio/entregadores.js";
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
const F = { semanaInicio: "2026-11-16", semanaFim: "2026-11-22", prazoDaNota: "2026-11-24", vencimento: "2026-11-25", entregas: 30, valorCentavos: 45000,
  ajustesCentavos: 0, situacaoDocumental: "AGUARDANDO_NF", situacaoPagamento: "A_VENCER", duplicidade: null, entregador: { chave: ENT.chave, nome: ENT.nome } };
const NOTA = (x = {}) => base({ tipoDocumento: "NOTA_FISCAL", intencao: "OUTRA", valorCentavos: 45000, competencia: "2026-11", dataEmissao: "2026-11-23", favorecido: ENT.nome,
  pagador: "Empresa Alfa Sintética", documentoDestinatario: "11.222.333/0001-81", identificadorDocumento: "123", confianca: "ALTA", ...x });
const evento = (sha) => ({ eventoId: `ev-${sha}`, texto: "nota", tipo: "documento", midia: { mime: "application/pdf", referencia: "mova/evidencias/sint", sha256: sha.repeat(64) } });
const grupo = CFG.gruposAutorizados[1];

function montar(leituras, fx = {}) {
  const a = criarArmazenamentoMemoria({ relogio: () => new Date("2026-11-23T13:00:00Z") });
  const enviados = []; // gateway simulado: nada sai de verdade
  const armazenamento = { ...a, saida: { ...a.saida, async enfileirar(r) { enviados.push(r); return a.saida.enfileirar(r); } } };
  const fechamentos = [{ ...F, ...fx }];
  const porta = { async ler(nome, escopo, args) {
    if (nome === "detalharFechamentoDoEntregador") { const f = fechamentos.find((x) => x.semanaInicio === args.inicio && x.entregador.chave === args.entregador); if (!f) throw Object.assign(new Error("x"), { codigo: "FV2_NAO_ENCONTRADO" }); return f; }
    if (nome === "consultarEntregador") return { fechamentos: fechamentos.filter((x) => x.entregador.chave === args.entregador) };
    if (nome === "consultarEntregadoresProprios") return { fechamentos };
    throw new Error(`leitura inesperada ${nome}`);
  } };
  const anexos = [];
  const operacional = { identidade: "svc", async pode() { return true; }, async chamar(acao, esc, args) { anexos.push({ acao, args }); return { documento: { id: `doc-${anexos.length}` }, situacaoDocumental: "NF_RECEBIDA" }; } };
  let i = 0;
  const extrator = { async extrair() { return leituras[Math.min(i++, leituras.length - 1)](); } };
  const e = criarEntregadoresMova({ cfg: CFG, porta, armazenamento, extrator, operacional, obterEvidencia: async () => new Uint8Array([37, 80, 68, 70]), relogio: () => new Date("2026-11-23T13:00:00Z") });
  return { e, a, enviados, fechamentos, anexos };
}
const notas = (s) => s.a.notasEntregador.listar({ organizacaoId: ORG, unidadeId: ALFA });

test("C1 competência de outubro para pagamento de novembro: recusa, não anexa, não libera e avisa o entregador", async () => {
  const s = montar([async () => NOTA({ competencia: "2026-10", dataEmissao: "2026-10-31" })]);
  const r = await s.e.atender(evento("a"), grupo);
  assert.equal(r.decisao, "BLOQUEADO");
  assert.equal(r.motivo, "COMPETENCIA_DIVERGENTE");
  assert.match(r.resposta, /outubro\/2026/);
  assert.match(r.resposta, /novembro\/2026/);
  assert.match(r.resposta, /NÃO foi aceita e o pagamento não está liberado/);
  assert.match(r.resposta, /nova NFS-e com a competência de novembro\/2026/);
  assert.ok(r.resposta.includes(FRASE_NOTA_FISCAL));
  assert.equal(s.anexos.length, 0, "nada é anexado nem aprovado no Financeiro");
  assert.equal(s.fechamentos[0].situacaoDocumental, "AGUARDANDO_NF", "a semana continua aguardando a nota correta");
  const [n] = await notas(s);
  assert.equal(n.estado, "RECUSADA");
  assert.match(n.motivo, /^COMPETENCIA_DIVERGENTE:2026-10!=2026-11$/);
  assert.equal(n.conferencia, "DIVERGENTE");
});

test("C2 competência correta (novembro): segue o fluxo normal e é anexada", async () => {
  const s = montar([async () => NOTA()]);
  const r = await s.e.atender(evento("a"), grupo);
  assert.equal(r.decisao, "EXECUTADO");
  assert.equal(s.anexos.length, 1);
  assert.equal((await notas(s))[0].estado, "ANEXADA");
});

test("C3 reenvio do MESMO arquivo errado: repete a orientação, sem nova auditoria nem novo aviso ao grupo", async () => {
  const s = montar([async () => NOTA({ competencia: "2026-10" })]);
  await s.a.automacoes.definir({ nome: AUTOMACAO.AVISO_GRUPO, organizacaoId: ORG, unidadeId: ALFA, ativa: true, horario: "00:00" });
  await s.e.atender(evento("a"), grupo);
  const noGrupo = () => s.enviados.filter((m) => m.grupoId === GRUPO_ALFA).length;
  assert.equal(noGrupo(), 1, "a gerência é avisada uma vez");
  const r2 = await s.e.atender(evento("a"), grupo);
  assert.equal(r2.decisao, "DUPLICADO");
  assert.equal(r2.motivo, "COMPETENCIA_DIVERGENTE_JA_AVISADA");
  assert.match(r2.resposta, /outubro\/2026/);
  assert.equal(noGrupo(), 1, "nenhum aviso repetido ao grupo");
  assert.equal((await notas(s)).length, 1, "nenhuma nota duplicada");
});

test("C4 outra nota errada (arquivo diferente) avisa de novo; depois a nota correta é aceita (a errada não bloqueia a semana)", async () => {
  const s = montar([async () => NOTA({ competencia: "2026-10" }), async () => NOTA({ competencia: "2026-09" }), async () => NOTA()]);
  const r1 = await s.e.atender(evento("a"), grupo);
  const r2 = await s.e.atender(evento("b"), grupo);
  assert.equal(r1.motivo, "COMPETENCIA_DIVERGENTE");
  assert.equal(r2.motivo, "COMPETENCIA_DIVERGENTE");
  assert.match(r2.resposta, /setembro\/2026/);
  const r3 = await s.e.atender(evento("c"), grupo);
  assert.equal(r3.decisao, "EXECUTADO");
  assert.equal(s.anexos.length, 1);
  assert.deepEqual((await notas(s)).map((n) => n.estado).sort(), ["ANEXADA", "RECUSADA", "RECUSADA"]);
});

test("C5 domínio: competência de outro mês tem motivo próprio com lida × esperada; semana que vira o mês aceita os dois meses", () => {
  const c = conferirNotaDoEntregador({ leitura: NOTA({ competencia: "2026-10" }), fechamento: F, empresa: "Empresa Alfa Sintética", cnpjTomador: "11222333000181" });
  assert.equal(c.resultado, "DIVERGENTE");
  assert.ok(c.motivos.includes("COMPETENCIA_DIVERGENTE"));
  assert.deepEqual({ lida: c.competencia.lida, esperada: [...c.competencia.esperada] }, { lida: "2026-10", esperada: ["2026-11"] });
  const virada = { ...F, semanaInicio: "2026-11-30", semanaFim: "2026-12-06" };
  for (const m of ["2026-11", "2026-12"]) assert.ok(!conferirNotaDoEntregador({ leitura: NOTA({ competencia: m }), fechamento: virada, empresa: "Empresa Alfa Sintética", cnpjTomador: "11222333000181" }).motivos.includes("COMPETENCIA_DIVERGENTE"));
  assert.equal(mesPorExtenso("2026-10"), "outubro/2026");
});

// ---- Nota SUBSTITUTIVA (caso real de 30/11: semana já APROVADA com a nota de outubro; a nota correta chegou depois) ----
async function semearNotaDeOutubro(s, sha = "9") {
  const { nota } = await s.a.notasEntregador.registrar({ organizacaoId: ORG, unidadeId: ALFA, entregador: ENT.chave, semanaInicio: F.semanaInicio, sha256: sha.repeat(64), eventoId: "ev-antigo" });
  await s.a.notasEntregador.registrarLeitura(nota.id, { leitura: { competencia: "2026-10", motivos: ["PERIODO_DIFERENTE"] }, conferencia: "DIVERGENTE" });
  await s.a.notasEntregador.concluir(nota.id, { estado: "ANEXADA", situacaoDocumental: "NF_APROVADA" });
}

test("C6 semana APROVADA com a nota de outubro: a nota nova de novembro que CONFERE entra como substitutiva (auditada), sem intervenção no banco", async () => {
  const s = montar([async () => NOTA()], { situacaoDocumental: "NF_APROVADA" });
  await semearNotaDeOutubro(s);
  const r = await s.e.atender(evento("a"), grupo);
  assert.equal(r.decisao, "EXECUTADO");
  assert.equal(s.anexos.length, 1, "anexada pelo fluxo oficial (o Financeiro volta a conferir)");
  assert.deepEqual((await notas(s)).map((n) => n.estado).sort(), ["ANEXADA", "RECUSADA"], "só UMA nota vigente por obrigação; a antiga fica no histórico como substituída");
  assert.equal((await notas(s)).filter((n) => n.estado === "RECUSADA")[0].motivo.startsWith("SUBSTITUIDA_POR:"), true);
  const trilha = (await s.a.auditoria.listar?.()) ?? null;
  if (trilha) assert.ok(trilha.some((x) => x.acao === "NOTA_ENTREGADOR_SUBSTITUTIVA"));
});

test("C7 pagamento JÁ LIBERADO ou PAGO: nota nova nunca substitui", async () => {
  for (const fx of [{ situacaoDocumental: "LIBERADO_PAGAMENTO" }, { situacaoDocumental: "NF_APROVADA", situacaoPagamento: "PAGO" }]) {
    const s = montar([async () => NOTA()], fx);
    await semearNotaDeOutubro(s);
    const r = await s.e.atender(evento("a"), grupo);
    assert.notEqual(r.decisao, "EXECUTADO");
    assert.equal(s.anexos.length, 0);
  }
});

test("C8 substitutiva que NÃO confere (valor diferente): recusada, nada anexado, a nota anterior segue", async () => {
  const s = montar([async () => NOTA({ valorCentavos: 40000 })], { situacaoDocumental: "NF_APROVADA" });
  await semearNotaDeOutubro(s);
  const r = await s.e.atender(evento("a"), grupo);
  assert.equal(r.motivo, "SUBSTITUTIVA_NAO_CONFERE");
  assert.equal(s.anexos.length, 0);
});

test("C9 semana aprovada cuja nota anterior CONFERIA (sem divergência): não aceita substituta", async () => {
  const s = montar([async () => NOTA()], { situacaoDocumental: "NF_APROVADA" });
  const { nota } = await s.a.notasEntregador.registrar({ organizacaoId: ORG, unidadeId: ALFA, entregador: ENT.chave, semanaInicio: F.semanaInicio, sha256: "8".repeat(64), eventoId: "ev-ok" });
  await s.a.notasEntregador.registrarLeitura(nota.id, { leitura: { competencia: "2026-11", motivos: [] }, conferencia: "CONFERE" });
  await s.a.notasEntregador.concluir(nota.id, { estado: "ANEXADA" });
  const r = await s.e.atender(evento("a"), grupo);
  assert.notEqual(r.decisao, "EXECUTADO");
  assert.equal(s.anexos.length, 0);
});
