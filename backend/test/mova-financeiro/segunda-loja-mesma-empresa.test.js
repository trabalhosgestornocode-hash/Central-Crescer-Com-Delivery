// SEGUNDA LOJA DA MESMA EMPRESA NA CONVERSA (10/12/2026). Uma empresa com DUAS lojas habilitadas no mesmo grupo de contas a pagar,
// mais uma loja de outra empresa. A marca sozinha nunca escolhe a loja; o pagador da empresa também não (ele é da empresa, não da
// loja); só o nome específico da loja, o documento EXCLUSIVO da loja confirmado pelo dono ou a resposta de quem pode escolhem.
// Na dúvida, a pergunta oferece só as lojas da marca citada (ou da empresa pagadora), nunca a lista inteira da conversa.
// Tudo sintético: "Sanduba" e "Gelato no Ponto" são redes fictícias; documentos fictícios.
import assert from "node:assert/strict";
import { test } from "node:test";
import { validarConfiguracao } from "../../src/modules/mova-financeiro/index.js";
import { RESULTADO_UNIDADE, resolverUnidade, revalidarUnidadeDaProposta } from "../../src/modules/mova-financeiro/dominio/unidade.js";
import { RESPOSTA } from "../../src/modules/mova-financeiro/aplicacao/respostas.js";

const ORG_S = "aaaaaaaa-0000-4000-8000-000000000001"; // empresa Sanduba: duas lojas
const ORG_G = "aaaaaaaa-0000-4000-8000-000000000002"; // empresa Gelato: uma loja
const CENTRO = "bbbbbbbb-0000-4000-8000-0000000000a1";
const NORTE = "bbbbbbbb-0000-4000-8000-0000000000a2";
const GELATO = "bbbbbbbb-0000-4000-8000-0000000000b1";
const GRUPO = "120000000000000009@g.us";
const SERVICO = "eeeeeeee-0000-4000-8000-0000000000a2";
const fontes = { situacao: "CONFIRMADA", sistemaDeLoja: "SAIPOS", plataformas: ["IFOOD"], anotaAiPelaSaipos: false };
const DOC_CENTRO = "11222333000181"; // fictício, exclusivo da loja Centro
const DOC_NORTE = "44555666000172"; // fictício, exclusivo da loja Norte Shopping

const configuracao = ({ pagadoresNorte = [{ nome: "N FULANA COMERCIO LTDA" }, { documento: DOC_NORTE, exclusivoDaLoja: true }], comNorte = true } = {}) => validarConfiguracao({
  modo: "SIMULACAO", identidadeServico: { usuarioId: SERVICO },
  unidades: [
    { organizacaoId: ORG_S, unidadeId: CENTRO, nome: "Sanduba Centro", apelidos: ["sanduba", "sanduba centro"], fontes, pagadores: [{ nome: "SANDUBA ALIMENTOS LTDA" }, { documento: DOC_CENTRO, exclusivoDaLoja: true }] },
    ...(comNorte ? [{ organizacaoId: ORG_S, unidadeId: NORTE, nome: "Sanduba Norte Shopping", apelidos: ["sanduba norte shopping", "norte shopping", "sanduba norte"], fontes, pagadores: pagadoresNorte }] : []),
    { organizacaoId: ORG_G, unidadeId: GELATO, nome: "Gelato no Ponto", apelidos: ["gelato", "gelato no ponto"], fontes, pagadores: [{ nome: "GELATO COMERCIO" }] },
  ],
  gruposAutorizados: [{ grupoId: GRUPO, unidades: comNorte ? [CENTRO, NORTE, GELATO] : [CENTRO, GELATO], acesso: "ABERTO", multiempresa: true }],
  unidadesNaoHabilitadas: comNorte ? [] : [{ organizacaoId: ORG_S, unidadeId: NORTE, nome: "Sanduba Norte Shopping" }],
  cadastroDeUnidades: "CONSULTADO",
});
const cfg = configuracao();
const grupo = { unidades: [CENTRO, NORTE, GELATO] };
const r = (textos, x = {}, c = cfg, g = grupo) => resolverUnidade({ cfg: c, grupo: g, textos: [].concat(textos), ...x });
const nomes = (u) => (u.candidatas ?? []).map((x) => x.nome).sort();

test("mensagem explicitamente da segunda loja: identificada pelo nome específico, também com variações", () => {
  for (const t of ["Vegetais sanduba norte shopping", "Royalties SANDUBA NORTE SHOPPING entre 04/11 e 10/11", "aluguel do norte shopping", "Internet sanduba norte"]) {
    const u = r(t);
    assert.equal(u.resultado, RESULTADO_UNIDADE.IDENTIFICADA, t);
    assert.equal(u.unidade.unidadeId, NORTE, t);
  }
});

test("mensagem explicitamente da primeira loja e da loja de outra empresa: identificadas", () => {
  assert.equal(r("Compra de bebidas para sanduba centro").unidade?.unidadeId, CENTRO);
  assert.equal(r("Castanhas para o gelato no ponto").unidade?.unidadeId, GELATO);
  assert.equal(r("castanhas gelato").unidade?.unidadeId, GELATO); // marca de uma loja só: inequívoca
});

test("só a marca comum às duas lojas: não escolhe; a pergunta oferece só as duas lojas da marca", () => {
  const u = r("Compra de cambros sanduba");
  assert.equal(u.resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA);
  assert.equal(u.unidade, null);
  assert.deepEqual(nomes(u), ["Sanduba Centro", "Sanduba Norte Shopping"]);
  const pergunta = RESPOSTA.unidadeNaoIdentificada(nomes(u), { texto: "Compra de cambros sanduba" });
  assert.match(pergunta, /pertence à Sanduba Centro ou à Sanduba Norte Shopping\?/);
  assert.doesNotMatch(pergunta, /Gelato/);
});

test("mensagem sem nenhuma evidência: não escolhe e não restringe a pergunta (todas as lojas da conversa)", () => {
  const u = r("comprovante");
  assert.equal(u.resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA);
  assert.equal(u.candidatas, undefined);
});

test("pagador da EMPRESA (nome, sem documento exclusivo): identifica a empresa, nunca a loja — pergunta só entre as lojas dela", () => {
  const u = r("", { pagador: "SANDUBA ALIMENTOS LTDA" });
  assert.equal(u.resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA);
  assert.equal(u.evidencia, "EMPRESA_COM_VARIAS_LOJAS");
  assert.deepEqual(nomes(u), ["Sanduba Centro"].concat("Sanduba Norte Shopping").sort());
});

test("documento EXCLUSIVO da loja confirmado pelo dono: identifica a loja sem legenda", () => {
  const n = r("", { pagador: "N FULANA COMERCIO LTDA", documentoPagador: "44.555.666/0001-72" });
  assert.equal(n.resultado, RESULTADO_UNIDADE.IDENTIFICADA);
  assert.equal(n.unidade.unidadeId, NORTE);
  assert.equal(n.evidencia, "DOCUMENTO_EXCLUSIVO_DO_PAGADOR");
  const c = r("", { documentoPagador: DOC_CENTRO });
  assert.equal(c.unidade?.unidadeId, CENTRO);
});

test("titular que atende as duas lojas (mesmo nome cadastrado nas duas): o cadastro é recusado — nunca roteia sozinho", () => {
  assert.throws(() => configuracao({ pagadoresNorte: [{ nome: "SANDUBA ALIMENTOS LTDA" }] }), /pagador_ambiguo/);
});

test("pago pela conta da primeira loja para a segunda (salário/VR adiantado): operação entre lojas, devedora = a citada", () => {
  const u = r("VT e VR 08/12 a 14/12 sanduba norte shopping. Obs: transferir para sanduba centro", { pagador: "SANDUBA ALIMENTOS LTDA", documentoPagador: DOC_CENTRO });
  // a legenda cita as DUAS lojas e o pagador é uma delas: a outra é a devedora
  assert.equal(u.resultado, RESULTADO_UNIDADE.PAGO_POR_OUTRA_UNIDADE);
  assert.equal(u.unidade.unidadeId, NORTE);
  assert.equal(u.pagadora.unidadeId, CENTRO);
});

test("legenda cita as duas lojas sem pagador que desempate: conflito, nada é escolhido", () => {
  const u = r("Coca cola sanduba centro norte shopping");
  assert.equal(u.resultado, RESULTADO_UNIDADE.CONFLITANTE);
  assert.equal(u.unidade, null);
});

test("texto de uma loja × documento exclusivo da outra: nunca identifica direto — vira pergunta de operação entre lojas", () => {
  const u = r("Vegetais sanduba centro", { documentoPagador: DOC_NORTE });
  assert.notEqual(u.resultado, RESULTADO_UNIDADE.IDENTIFICADA);
  assert.equal(u.resultado, RESULTADO_UNIDADE.PAGO_POR_OUTRA_UNIDADE); // o motor PERGUNTA; sem resposta, nada é gravado
  assert.equal(u.unidade.unidadeId, CENTRO);
  assert.equal(u.pagadora.unidadeId, NORTE);
});

test("a IA sugerindo a outra loja não muda o texto explícito: conflito", () => {
  const u = r("Vegetais sanduba norte shopping", { sugestaoIa: "Sanduba Centro" });
  assert.equal(u.resultado, RESULTADO_UNIDADE.CONFLITANTE);
});

test("isolamento: segunda loja ainda NÃO habilitada continua bloqueando (nada vai para a primeira loja)", () => {
  const c0 = configuracao({ comNorte: false });
  const u = r("Vegetais sanduba norte shopping", {}, c0, { unidades: [CENTRO, GELATO] });
  assert.equal(u.resultado, RESULTADO_UNIDADE.NAO_HABILITADA);
  assert.equal(u.unidade, null);
  // e o documento exclusivo da Centro com legenda da Norte também não redireciona
  const u2 = r("Vegetais sanduba norte shopping", { documentoPagador: DOC_CENTRO }, c0, { unidades: [CENTRO, GELATO] });
  assert.equal(u2.resultado, RESULTADO_UNIDADE.NAO_HABILITADA);
});

test("isolamento: conversa que não inclui a segunda loja nunca grava nela", () => {
  const u = r("Vegetais sanduba norte shopping", {}, cfg, { unidades: [CENTRO, GELATO] });
  assert.equal(u.resultado, RESULTADO_UNIDADE.FORA_DO_GRUPO);
  assert.equal(u.unidade, null);
});

test("revalidação: proposta criada na primeira loja com evidência da segunda é contradita (nunca aprovar)", () => {
  const proposta = { unidadeId: CENTRO, leitura: { pagador: "N FULANA COMERCIO LTDA", documentoPagador: DOC_NORTE } };
  const v = revalidarUnidadeDaProposta({ cfg, proposta, evento: { grupoId: GRUPO, texto: "Compras de cambros sanduba" } });
  assert.equal(v.ok, false);
  assert.equal(v.contradiz, true);
});
