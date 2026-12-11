// MOVA CORE × consulta MULTIEMPRESA (incidente real de 11/12/2026): a pessoa alcança 3 unidades de 2 empresas no MESMO grupo e pediu as três;
// o núcleo só enxergava a empresa da unidade escolhida. Sem banco: núcleo simulado que registra o ESCOPO que recebeu. Dados sintéticos.
import test from "node:test";
import assert from "node:assert/strict";
import { criarConversaWhatsapp, MODO_CONVERSA } from "../../src/modules/mova-core/conversaWhatsapp.js";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001"; // empresa com duas lojas
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002"; // outra empresa
const LOJA_1 = "aaaaaaaa-0000-4000-8000-0000000000a1"; // Subway Saci
const LOJA_2 = "aaaaaaaa-0000-4000-8000-0000000000a2"; // Subway North Shopping
const LOJA_3 = "bbbbbbbb-0000-4000-8000-0000000000b1"; // Açaí no Grau Saci
const GRUPO = "120363000000000001@g.us";
const G = (u, o, nome, apelidos) => ({ organizacaoId: o, unidadeId: u, nome, apelidos });
const CFG = { unidades: [
  G(LOJA_3, ORG_B, "Açaí no Grau Saci", ["acai", "acai saci", "acai no grau"]),
  G(LOJA_1, ORG_A, "Subway Saci", ["subway saci"]),
  G(LOJA_2, ORG_A, "Subway North Shopping", ["north", "north shopping", "subway north", "subway north shopping"]),
] };
const GESTOR = { ids: ["x"], perfil: "FINANCEIRO", unidades: [LOJA_1, LOJA_2, LOJA_3] };
const SO_LOJA_1 = { ids: ["y"], perfil: "FINANCEIRO", unidades: [LOJA_1] };
const SEM_VALOR = { ids: ["z"], perfil: "OPERACIONAL", unidades: [LOJA_1, LOJA_3] };
const GRUPO_CFG = { grupoId: GRUPO, unidades: [LOJA_3, LOJA_1, LOJA_2], acesso: "LISTA" };

function montar({ piloto = [LOJA_1, LOJA_2, LOJA_3], falhaEm = null, escrita = true } = {}) {
  const entradas = [];
  const core = { responder: async (e) => {
    entradas.push(e);
    if (falhaEm && e.organizacaoId === falhaEm) return { texto: null, motivo: "IA_INDISPONIVEL" };
    const nomes = e.unidadesPermitidas.map((u) => u.nome).join(" e ");
    return { texto: `Resumo de ${nomes}.`, motivo: "RESPONDIDO", requisicaoId: e.requisicaoId, ferramentas: [{ nome: "contas_a_pagar" }], uso: { custoMicrousd: 10 }, latenciaMs: 5, blocos: [] };
  } };
  const eventos = [];
  const c = criarConversaWhatsapp({ core, cfg: CFG, modo: MODO_CONVERSA.RESPOSTA, unidadesDoPiloto: piloto, identidadeServico: "svc", grupos: [GRUPO], escrita, registrar: (x) => eventos.push(x), valoresNoGrupo: async () => true });
  const pergunta = (texto, participante = GESTOR, id = "e1") => c.atender({ evento: { tipo: "TEXTO", texto, grupoId: GRUPO, participanteId: "p", eventoId: id }, grupo: GRUPO_CFG, participante });
  return { entradas, eventos, pergunta };
}

test("CM-01 as TRÊS unidades (2 empresas): uma consulta por empresa, cada uma só com as unidades da própria empresa, sem escrita", async () => {
  const s = montar();
  const r = await s.pergunta("MOVA, confirme se as três unidades estão operacionais: Subway Saci, Subway North Shopping e Açaí no Grau Saci. Consulte e informe separadamente.");
  assert.equal(s.entradas.length, 2, "uma consulta por empresa");
  const porOrg = Object.fromEntries(s.entradas.map((e) => [e.organizacaoId, e.unidadesPermitidas.map((u) => u.id).sort()]));
  assert.deepEqual(porOrg[ORG_A], [LOJA_1, LOJA_2].sort());
  assert.deepEqual(porOrg[ORG_B], [LOJA_3]);
  for (const e of s.entradas) { assert.equal(e.autorizacaoDeEscrita.pode, false); assert.equal(e.autorizacaoDeEscrita.motivo, "CONSULTA_MULTIEMPRESA"); }
  assert.match(r.texto, /Subway Saci e Subway North Shopping/); assert.match(r.texto, /Açaí no Grau Saci/);
  assert.equal(r.escopos.length, 2); assert.equal(r.motivo, "CONSULTA_MULTIEMPRESA");
});
test("CM-02 'as três unidades' sem citar nomes ('todas', 'consolidado') também alcança as duas empresas", async () => {
  for (const t of ["MOVA, apresente o consolidado financeiro das três unidades", "mova, contas em aberto de todas as unidades"]) {
    const s = montar(); await s.pergunta(t);
    assert.equal(s.entradas.length, 2, t);
  }
});
test("CM-03 duas empresas citadas: Saci e Açaí; a North NÃO entra (menor privilégio: só o pedido)", async () => {
  const s = montar(); await s.pergunta("MOVA, quanto temos de contas em aberto na Subway Saci e no Açaí no Grau Saci?");
  assert.equal(s.entradas.length, 2);
  const ids = s.entradas.flatMap((e) => e.unidadesPermitidas.map((u) => u.id));
  assert.ok(ids.includes(LOJA_1) && ids.includes(LOJA_3)); assert.ok(!ids.includes(LOJA_2), "North não foi pedida");
});
test("CM-04 uma unidade só (Saci, North ou Açaí): fluxo de sempre, UMA consulta, escopo da própria empresa", async () => {
  for (const [t, esperada, org] of [["mova, contas vencidas da subway saci", LOJA_1, ORG_A], ["mova, quais são as contas vencidas da North?", LOJA_2, ORG_A], ["mova, contas em aberto do açaí no grau saci", LOJA_3, ORG_B]]) {
    const s = montar(); const r = await s.pergunta(t);
    assert.equal(s.entradas.length, 1, t); assert.equal(s.entradas[0].unidadeId, esperada); assert.equal(s.entradas[0].organizacaoId, org);
    assert.ok(!r.escopos, "não é consulta multiempresa");
  }
});
test("CM-05 duas lojas da MESMA empresa (Saci + North): uma consulta com as duas (já funcionava; não regride)", async () => {
  const s = montar(); await s.pergunta("mova, compare as despesas da subway saci e da subway north shopping neste mês");
  assert.equal(s.entradas.length, 1); assert.deepEqual(s.entradas[0].unidadesPermitidas.map((u) => u.id).sort(), [LOJA_1, LOJA_2].sort());
});
test("CM-06 pessoa autorizada só para UMA unidade não alcança as demais, mesmo pedindo as três", async () => {
  const s = montar(); const r = await s.pergunta("mova, situação das três unidades: subway saci, north e açaí", SO_LOJA_1);
  assert.equal(s.entradas.length, 1); assert.deepEqual(s.entradas[0].unidadesPermitidas.map((u) => u.id), [LOJA_1]);
  assert.ok(!r.escopos);
});
test("CM-07 pessoa sem autorização no grupo/nas unidades: o núcleo não é chamado", async () => {
  const s = montar(); const r = await s.pergunta("mova, três unidades", { ids: ["w"], perfil: "FINANCEIRO", unidades: [] });
  assert.equal(r, null); assert.equal(s.entradas.length, 0);
});
test("CM-08 unidade fora do PILOTO (ex.: North ainda não liberada ao núcleo) nunca é consultada: só as liberadas entram", async () => {
  const s = montar({ piloto: [LOJA_1, LOJA_3] }); await s.pergunta("MOVA, as três unidades: subway saci, subway north shopping e açaí no grau saci");
  const ids = s.entradas.flatMap((e) => e.unidadesPermitidas.map((u) => u.id));
  assert.ok(!ids.includes(LOJA_2), "North não está no piloto");
  assert.ok(ids.includes(LOJA_1) && ids.includes(LOJA_3));
});
test("CM-09 perfil sem valores (OPERACIONAL) nunca recebe valores: capacidade conferida por unidade", async () => {
  const s = montar(); await s.pergunta("mova, subway saci e açaí no grau saci", SEM_VALOR);
  assert.ok(s.entradas.length >= 1); for (const e of s.entradas) assert.equal(e.perfil.consultas, "SEM_VALORES");
});
test("CM-10 falha parcial: a empresa que falhou é NOMEADA e nada é inventado para ela", async () => {
  const s = montar({ falhaEm: ORG_B }); const r = await s.pergunta("mova, as três unidades: subway saci, subway north shopping e açaí no grau saci");
  assert.equal(r.motivo, "CONSULTA_MULTIEMPRESA_PARCIAL");
  assert.match(r.texto, /Não consegui consultar agora: Açaí no Grau Saci/); assert.match(r.texto, /Nada foi estimado/);
  assert.doesNotMatch(r.texto, /Resumo de Açaí/);
});
test("CM-11 todas as empresas falharam: resposta de falha em TEXTO, nunca devolvida ao motor atual (que também interpreta registros), nada inventado", async () => {
  const core = { responder: async () => ({ texto: null, motivo: "IA_INDISPONIVEL" }) };
  const c = criarConversaWhatsapp({ core, cfg: CFG, modo: MODO_CONVERSA.RESPOSTA, unidadesDoPiloto: [LOJA_1, LOJA_3], identidadeServico: "svc", grupos: [GRUPO], valoresNoGrupo: async () => true });
  const r = await c.atender({ evento: { tipo: "TEXTO", texto: "mova, subway saci e açaí no grau saci", grupoId: GRUPO, participanteId: "p", eventoId: "e9" }, grupo: GRUPO_CFG, participante: GESTOR });
  assert.equal(r.motivo, "CONSULTA_MULTIEMPRESA_FALHOU"); assert.match(r.texto, /Não consegui consultar agora/); assert.match(r.texto, /Nada foi estimado nem registrado/);
  assert.deepEqual(r.escopos, []);
});
test("CM-12 troca de contexto: depois de falar do Açaí, 'a North' vai para a empresa da North; e 'as três' alcança as duas", async () => {
  const s = montar();
  await s.pergunta("mova, contas do açaí no grau saci", GESTOR, "e1");
  await s.pergunta("mova, e a north?", GESTOR, "e2");
  assert.equal(s.entradas[1].unidadeId, LOJA_2); assert.equal(s.entradas[1].organizacaoId, ORG_A);
  await s.pergunta("mova, as três unidades", GESTOR, "e3");
  assert.equal(s.entradas.length, 4);
});
test("CM-13 isolamento: o texto de escopo só traz nomes de unidades da própria empresa; cada requisição tem identificador próprio", async () => {
  const s = montar(); await s.pergunta("mova, as três unidades: subway saci, subway north shopping e açaí no grau saci", GESTOR, "e5");
  const [a, b] = s.entradas;
  assert.notEqual(a.requisicaoId, b.requisicaoId);
  const escopoDe = (e) => e.texto.match(/\[Escopo desta consulta: ([^\]]*?)\./)[1];
  const ea = s.entradas.find((e) => e.organizacaoId === ORG_B);
  assert.doesNotMatch(escopoDe(ea), /Subway/); assert.match(escopoDe(ea), /Açaí/);
});
test("CM-14 modo SOMBRA não responde (e não vaza): null", async () => {
  const core = { responder: async (e) => ({ texto: "x", motivo: "RESPONDIDO", requisicaoId: e.requisicaoId }) };
  const c = criarConversaWhatsapp({ core, cfg: CFG, modo: MODO_CONVERSA.SOMBRA, unidadesDoPiloto: [LOJA_1, LOJA_3], identidadeServico: "svc", grupos: [GRUPO], valoresNoGrupo: async () => true });
  assert.equal(await c.atender({ evento: { tipo: "TEXTO", texto: "mova, subway saci e açaí no grau saci", grupoId: GRUPO, participanteId: "p", eventoId: "e1" }, grupo: GRUPO_CFG, participante: GESTOR }), null);
});

// Os três gestores (dados sintéticos): cada um com o próprio alcance; ninguém soma poder.
const JOAO = { ids: ["j"], perfil: "FINANCEIRO", unidades: [LOJA_1, LOJA_2, LOJA_3] };
const JAILTON = { ids: ["k"], perfil: "FINANCEIRO", unidades: [LOJA_1, LOJA_2, LOJA_3] };
const VANESSA = { ids: ["v"], perfil: "FINANCEIRO", unidades: [LOJA_1, LOJA_2, LOJA_3] };
for (const [nome, p] of [["João Pedro", JOAO], ["Jailton", JAILTON], ["Vanessa", VANESSA]]) {
  test(`CM-15 ${nome}: consulta as três unidades em uma conversa, por empresa, sem escrita`, async () => {
    const s = montar(); const r = await s.pergunta("MOVA, apresente o consolidado financeiro das três unidades", p);
    assert.equal(s.entradas.length, 2); assert.equal(r.escopos.length, 2);
    assert.ok(s.entradas.every((e) => e.autorizacaoDeEscrita.pode === false));
    assert.deepEqual(new Set(s.entradas.flatMap((e) => e.unidadesPermitidas.map((u) => u.id))), new Set([LOJA_1, LOJA_2, LOJA_3]));
  });
}
test("CM-16 gestor com alcance parcial (Saci e Açaí) pedindo as três: a North NUNCA entra", async () => {
  const s = montar(); await s.pergunta("MOVA, as três unidades: subway saci, subway north shopping e açaí no grau saci", { ids: ["q"], perfil: "FINANCEIRO", unidades: [LOJA_1, LOJA_3] });
  assert.ok(!s.entradas.flatMap((e) => e.unidadesPermitidas.map((u) => u.id)).includes(LOJA_2));
});
test("CM-17 pedido de REGISTRO no fluxo multiempresa continua sem escrita (a autorização é negada à entrada do núcleo)", async () => {
  const s = montar({ escrita: true }); await s.pergunta("MOVA, lance uma despesa de 100 reais na subway saci e no açaí no grau saci");
  assert.ok(s.entradas.length >= 1 && s.entradas.every((e) => e.autorizacaoDeEscrita.pode === false));
});
