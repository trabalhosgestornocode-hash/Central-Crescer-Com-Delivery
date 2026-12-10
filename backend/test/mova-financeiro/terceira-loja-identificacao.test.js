// TERCEIRA LOJA NA CONVERSA — identificação da unidade (10/12/2026, Etapa 2). Mesmo formato de cadastro da produção, com dados
// FICTÍCIOS: a primeira loja da rede tem a MARCA sozinha como apelido ("sanduba"); a segunda é da mesma empresa e tem o seu CNPJ
// EXCLUSIVO; uma terceira loja é de outra empresa. Regras: CNPJ exclusivo identifica a loja; marca sozinha, nome de cidade, nome de
// colaborador e nome de pessoa física parecido com a razão social NUNCA escolhem a loja; o pagador não prevalece sobre a unidade
// responsável dita no texto (vira operação entre empresas); a pergunta é a homologada pela gestão.
import assert from "node:assert/strict";
import { test } from "node:test";
import { validarConfiguracao } from "../../src/modules/mova-financeiro/index.js";
import { RESULTADO_UNIDADE, resolverUnidade } from "../../src/modules/mova-financeiro/dominio/unidade.js";
import { RESPOSTA } from "../../src/modules/mova-financeiro/aplicacao/respostas.js";

const ORG_S = "aaaaaaaa-0000-4000-8000-000000000011";
const ORG_G = "aaaaaaaa-0000-4000-8000-000000000012";
const CENTRO = "bbbbbbbb-0000-4000-8000-0000000000c1";
const NORTE = "bbbbbbbb-0000-4000-8000-0000000000c2";
const GELATO = "bbbbbbbb-0000-4000-8000-0000000000d1";
const fontes = { situacao: "CONFIRMADA", sistemaDeLoja: "SAIPOS", plataformas: ["IFOOD"], anotaAiPelaSaipos: false };
const DOC_CENTRO = "11222333000181"; // fictício
const DOC_NORTE = "44555666000172"; // fictício

const cfg = validarConfiguracao({
  modo: "SIMULACAO", identidadeServico: { usuarioId: "eeeeeeee-0000-4000-8000-0000000000c9" },
  unidades: [
    { organizacaoId: ORG_S, unidadeId: CENTRO, nome: "Sanduba Centro", apelidos: ["sanduba", "sanduba centro"], fontes, pagadores: [{ nome: "SANDUBA ALIMENTOS LTDA" }, { documento: DOC_CENTRO, exclusivoDaLoja: true }] },
    { organizacaoId: ORG_S, unidadeId: NORTE, nome: "Sanduba Norte Shopping", apelidos: ["sanduba norte shopping", "norte shopping", "sanduba norte"], fontes,
      pagadores: [{ nome: "F. BELTRANA SILVA LIMA LTDA" }, { nome: "F.K BELTRANA SILVA LIMA LTDA" }, { documento: DOC_NORTE, exclusivoDaLoja: true }] },
    { organizacaoId: ORG_G, unidadeId: GELATO, nome: "Gelato no Ponto", apelidos: ["gelato", "gelato no ponto"], fontes, pagadores: [{ nome: "GELATO COMERCIO" }] },
  ],
  gruposAutorizados: [{ grupoId: "120000000000000019@g.us", unidades: [CENTRO, NORTE, GELATO], acesso: "ABERTO", multiempresa: true }],
  unidadesNaoHabilitadas: [],
  cadastroDeUnidades: "CONSULTADO",
});
const grupo = { unidades: [CENTRO, NORTE, GELATO] };
const r = (textos, x = {}) => resolverUnidade({ cfg, grupo, textos: [].concat(textos), ...x });
const nomes = (u) => (u.candidatas ?? []).map((x) => x.nome).sort();

test("T3-1 comprovante sem legenda com o CNPJ EXCLUSIVO da segunda loja: identificada pela evidência impressa", () => {
  for (const doc of [DOC_NORTE, "44.555.666/0001-72"]) {
    const u = r("", { pagador: "F. BELTRANA SILVA LIMA LTDA", documentoPagador: doc });
    assert.deepEqual([u.resultado, u.unidade?.unidadeId, u.evidencia], [RESULTADO_UNIDADE.IDENTIFICADA, NORTE, "DOCUMENTO_EXCLUSIVO_DO_PAGADOR"], doc);
  }
});

test("T3-2 só a marca, ou a marca com o nome da cidade (sem apelido cadastrado): pergunta entre as duas lojas da marca", () => {
  for (const t of ["Compras de cambros para sanduba", "Compras de cambros para sanduba cidadela", "Royalties SANDUBA"]) {
    const u = r(t);
    assert.equal(u.resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA, t);
    assert.deepEqual(nomes(u), ["Sanduba Centro", "Sanduba Norte Shopping"], t);
  }
});

test("T3-3 a pergunta é a homologada: 'Essa movimentação pertence à … ou à …?' (curta e com o documento)", () => {
  assert.equal(RESPOSTA.unidadeNaoIdentificada(["Sanduba Centro", "Sanduba Norte Shopping"]), "Essa movimentação pertence à Sanduba Centro ou à Sanduba Norte Shopping?");
  const longa = RESPOSTA.unidadeNaoIdentificada(["Sanduba Centro", "Sanduba Norte Shopping"], { valorCentavos: 41000, favorecido: "Fornecedora Sintética", texto: "cambros sanduba" });
  assert.match(longa, /: essa movimentação pertence à Sanduba Centro ou à Sanduba Norte Shopping\? Responda citando esta mensagem\./);
  assert.doesNotMatch(longa, /Gelato/);
});

test("T3-4 pagador só pelo NOME da empresa (sem CNPJ): não escolhe a loja quando a empresa tem duas lojas", () => {
  const u = r("", { pagador: "SANDUBA ALIMENTOS LTDA" });
  assert.equal(u.resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA);
  assert.deepEqual(nomes(u), ["Sanduba Centro", "Sanduba Norte Shopping"]);
});

test("T3-5 pessoa física com nome parecido com a razão social da segunda loja: nunca identifica a loja", () => {
  for (const pf of ["FULANA BELTRANA SILVA LIMA", "BELTRANA SILVA LIMA"]) {
    const u = r("Retirada de lucros", { pagador: pf });
    assert.notEqual(u.resultado, RESULTADO_UNIDADE.IDENTIFICADA, pf);
    assert.notEqual(u.unidade?.unidadeId, NORTE, pf);
  }
});

test("T3-6 nome de colaborador sozinho (pode atuar em mais de uma loja) não identifica nenhuma loja", () => {
  for (const t of ["VR Pessoa Fulana semana 08/12 a 14/12", "Diária Pessoa Ciclano", "Rescisão da Pessoa Beltrano pagar dia 10/12"]) {
    const u = r(t);
    assert.equal(u.resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA, t);
    assert.equal(u.unidade, null, t);
  }
});

test("T3-7 conflito pagador × unidade responsável: a segunda loja paga pela primeira (CNPJ exclusivo) ⇒ entre empresas, nunca lançamento silencioso no pagador", () => {
  const u = r("Vegetais sanduba centro", { pagador: "F. BELTRANA SILVA LIMA LTDA", documentoPagador: DOC_NORTE });
  assert.equal(u.resultado, RESULTADO_UNIDADE.PAGO_POR_OUTRA_UNIDADE);
  assert.equal(u.unidade?.unidadeId, CENTRO, "a despesa é da loja citada");
  assert.notEqual(u.unidade?.unidadeId, NORTE, "o pagador não prevalece sobre a unidade responsável");
});

test("T3-8 a primeira loja paga pela segunda (benefícios da segunda pagos com o CNPJ da primeira) ⇒ entre empresas, a despesa fica na segunda", () => {
  const u = r("VT e VR entre os dias 08/12 a 14/12 sanduba norte shopping. Obs: transferir para sanduba centro", { pagador: "SANDUBA ALIMENTOS LTDA", documentoPagador: DOC_CENTRO });
  assert.notEqual(u.unidade?.unidadeId, CENTRO, "não vai em silêncio para a pagadora");
  assert.ok([RESULTADO_UNIDADE.PAGO_POR_OUTRA_UNIDADE, RESULTADO_UNIDADE.CONFLITANTE].includes(u.resultado), u.resultado);
});

test("T3-9 ressarcimento da segunda loja para a primeira citando as duas: não escolhe sozinho", () => {
  const u = r("Devolução do sanduba norte shopping do salário que foi pago pelo sanduba centro", { pagador: "F. BELTRANA SILVA LIMA LTDA", documentoPagador: DOC_NORTE, documentoDestinatario: DOC_CENTRO });
  assert.notEqual(u.resultado, RESULTADO_UNIDADE.IDENTIFICADA, "duas lojas citadas: pergunta ou trata como entre empresas, nunca escolhe uma só");
});

test("T3-10 a loja de outra empresa continua identificada pela marca própria; a segunda loja pelo nome específico", () => {
  assert.equal(r("castanhas gelato").unidade?.unidadeId, GELATO);
  assert.equal(r("Pagamento internet sanduba norte shopping").unidade?.unidadeId, NORTE);
  assert.equal(r("Aluguel kds dezembro norte shopping").unidade?.unidadeId, NORTE);
});
