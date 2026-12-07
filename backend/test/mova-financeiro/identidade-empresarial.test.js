// MOVA 3.0 · Frente D — identidade empresarial centralizada (puro, sem banco). Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FORCA, PAPEL, RESULTADO, cnpjValido, cnpjsDaUnidade, documentosDaUnidade, identificarEmpresa, papeisDaLeitura, razoesSociaisDaUnidade, sugerirDocumentosDasUnidades } from "../../src/modules/mova-financeiro/dominio/identidadeEmpresarial.js";
import { conferirNotaDoEntregador } from "../../src/modules/mova-financeiro/dominio/entregadores.js";
import { criarAuxiliaresDeUnidade } from "../../src/modules/mova-financeiro/aplicacao/unidadesDoMova.js";

const CNPJ_ALFA = "11222333000181", CNPJ_BETA = "45723174000110", CNPJ_X = "11444777000161";
const ALFA = { unidadeId: "u-alfa", organizacaoId: "o1", nome: "Loja Alfa", empresa: "Loja Alfa", documentos: [], pagadores: { nomes: ["alfa alimentos ltda"], documentos: [CNPJ_ALFA] } };
const BETA = { unidadeId: "u-beta", organizacaoId: "o1", nome: "Loja Beta", empresa: "Loja Beta", documentos: [CNPJ_BETA], pagadores: { nomes: ["beta produtos"], documentos: [] } };
const UNIDADES = [ALFA, BETA];

test("ID-1 CNPJ: dígitos verificadores; repetidos, curtos e máscara parcial não valem", () => {
  assert.equal(cnpjValido("11.222.333/0001-81"), true);
  assert.equal(cnpjValido("11222333000182"), false);
  assert.equal(cnpjValido("11111111111111"), false);
  assert.equal(cnpjValido("123"), false);
  assert.equal(cnpjValido(null), false);
});

test("ID-2 documentos da unidade = `documentos` + documento dos titulares, com a ORIGEM; documento mascarado não conta; nada é inventado", () => {
  assert.deepEqual(documentosDaUnidade(ALFA), [{ documento: CNPJ_ALFA, origem: "TITULAR_CADASTRADO" }]);
  assert.deepEqual(documentosDaUnidade(BETA), [{ documento: CNPJ_BETA, origem: "DOCUMENTOS_DA_UNIDADE" }]);
  assert.deepEqual(documentosDaUnidade({ ...ALFA, pagadores: { nomes: [], documentos: ["***.222.333/0001-**"] } }), []);
  assert.deepEqual(cnpjsDaUnidade({ unidadeId: "x", documentos: [], pagadores: { nomes: ["fulano"], documentos: [] } }), [], "unidade sem documento cadastrado: lista vazia");
  assert.deepEqual([...razoesSociaisDaUnidade(ALFA)].sort(), ["alfa alimentos ltda", "loja alfa"], "razão social = titulares + empresa (apelido e marca não entram)");
});

test("ID-3 identificação por documento cadastrado é FORTE e autoriza; o mesmo documento em duas unidades é AMBÍGUO", () => {
  const r = identificarEmpresa({ unidades: UNIDADES, papel: PAPEL.TOMADOR, documento: "11.222.333/0001-81" });
  assert.deepEqual([r.resultado, r.forca, r.unidade.unidadeId, r.podeAutorizarEscrita], [RESULTADO.IDENTIFICADA, FORCA.FORTE, "u-alfa", true]);
  const dupla = [ALFA, { ...BETA, documentos: [CNPJ_ALFA] }];
  const a = identificarEmpresa({ unidades: dupla, papel: PAPEL.PAGADOR, documento: CNPJ_ALFA });
  assert.deepEqual([a.resultado, a.unidade, a.podeAutorizarEscrita, a.candidatas], [RESULTADO.AMBIGUA, null, false, ["u-alfa", "u-beta"]]);
});

test("ID-4 só o NOME (razão social/titular) é FRACO e NUNCA autoriza escrita; marca genérica, apelido e sugestão da IA não identificam", () => {
  const f = identificarEmpresa({ unidades: UNIDADES, papel: PAPEL.PAGADOR, nome: "ALFA ALIMENTOS LTDA" });
  assert.deepEqual([f.resultado, f.forca, f.unidade.unidadeId, f.podeAutorizarEscrita], [RESULTADO.IDENTIFICADA, FORCA.FRACA, "u-alfa", false]);
  for (const nome of ["Subway", "Loja", "alfa", "Beta Produtos Distribuidora"]) {
    const r = identificarEmpresa({ unidades: UNIDADES, papel: PAPEL.TOMADOR, nome });
    assert.equal(r.podeAutorizarEscrita, false, nome);
    assert.notEqual(r.forca, FORCA.FORTE, nome);
  }
  assert.equal(identificarEmpresa({ unidades: UNIDADES, papel: PAPEL.TOMADOR, nome: "Subway" }).resultado, RESULTADO.NAO_IDENTIFICADA, "marca genérica não decide");
  // sugestão da IA, sozinha, nunca identifica nem autoriza (sem documento e sem nome)
  const ia = identificarEmpresa({ unidades: UNIDADES, papel: PAPEL.PAGADOR, sugestaoIa: "Loja Alfa" });
  assert.deepEqual([ia.resultado, ia.podeAutorizarEscrita, ia.sugestaoIa], [RESULTADO.NAO_IDENTIFICADA, false, "Loja Alfa"]);
});

test("ID-5 nome cadastrado COM documento diferente é conflito (nunca escolhe pelo nome); documento desconhecido não identifica", () => {
  const c = identificarEmpresa({ unidades: UNIDADES, papel: PAPEL.PAGADOR, nome: "ALFA ALIMENTOS LTDA", documento: CNPJ_X });
  assert.deepEqual([c.resultado, c.unidade, c.podeAutorizarEscrita, c.evidencia], [RESULTADO.AMBIGUA, null, false, "NOME_CADASTRADO_COM_DOCUMENTO_DIFERENTE"]);
  const d = identificarEmpresa({ unidades: UNIDADES, papel: PAPEL.TOMADOR, documento: CNPJ_X });
  assert.deepEqual([d.resultado, d.evidencia], [RESULTADO.NAO_IDENTIFICADA, "DOCUMENTO_NAO_CADASTRADO"]);
  assert.throws(() => identificarEmpresa({ unidades: UNIDADES, papel: "QUALQUER", documento: CNPJ_ALFA }), /papel inválido/);
});

test("ID-6 o PAPEL decide o campo: comprovante (pagador × favorecido) e nota/boleto (tomador/pagador × emitente/fornecedor) — pagador nunca vira recebedor", () => {
  const comp = { tipoDocumento: "COMPROVANTE_PAGAMENTO", pagador: "Alfa Alimentos Ltda", documentoPagador: CNPJ_ALFA, favorecido: "Fornecedor X", documentoDestinatario: CNPJ_X };
  const p = papeisDaLeitura(comp);
  assert.deepEqual(Object.keys(p).sort(), [PAPEL.PAGADOR, PAPEL.RECEBEDOR].sort());
  assert.equal(p[PAPEL.PAGADOR].documento, CNPJ_ALFA);
  assert.equal(p[PAPEL.RECEBEDOR].documento, CNPJ_X, "no comprovante, documentoDestinatario é do RECEBEDOR (favorecido)");
  // o documento do recebedor NÃO identifica uma unidade como pagador: quem chama usa o campo do papel certo
  assert.equal(identificarEmpresa({ unidades: UNIDADES, papel: PAPEL.PAGADOR, ...p[PAPEL.RECEBEDOR] }).resultado, RESULTADO.NAO_IDENTIFICADA);
  const nota = { tipoDocumento: "NOTA_FISCAL", pagador: "Alfa Alimentos Ltda", documentoDestinatario: CNPJ_ALFA, favorecido: "Entregador", prestadorDocumento: "12345678909" };
  const n = papeisDaLeitura(nota);
  assert.equal(n[PAPEL.TOMADOR].documento, CNPJ_ALFA, "na nota, documentoDestinatario é do TOMADOR");
  assert.equal(n[PAPEL.EMITENTE].documento, "12345678909");
  assert.equal(identificarEmpresa({ unidades: UNIDADES, papel: PAPEL.TOMADOR, ...n[PAPEL.TOMADOR] }).forca, FORCA.FORTE);
  assert.deepEqual(papeisDaLeitura({ tipoDocumento: "OUTRO" }), {});
});

const NOTA = (extra = {}) => ({ leitura: { tipoDocumento: "NOTA_FISCAL", legivel: true, valorCentavos: 45000, competencia: "2026-11", favorecido: "Entregador Sintetico Um", pagador: "Alfa Alimentos Ltda", documentoDestinatario: CNPJ_ALFA, confianca: "ALTA", ...extra }, fechamento: { valorCentavos: 45000, semanaInicio: "2026-11-02", semanaFim: "2026-11-08", entregador: { nome: "Entregador Sintetico Um" } } });

test("ID-7 conferência do tomador usa o documento dos titulares cadastrados (antes ignorava): confere; outro CNPJ diverge; sem cadastro e sem nome continua inconclusivo", () => {
  const aux = criarAuxiliaresDeUnidade({ cfg: { identidadeServico: { usuarioId: "svc" }, unidades: UNIDADES, gruposAutorizados: [] } });
  assert.deepEqual(aux.cnpjsDe("u-alfa"), [CNPJ_ALFA]);
  assert.equal(aux.cnpjDe("u-alfa"), CNPJ_ALFA);
  assert.equal(aux.cnpjDe("u-inexistente"), null);
  const ok = conferirNotaDoEntregador({ ...NOTA(), ...aux.rotuloDe("u-alfa"), cnpjTomador: aux.cnpjsDe("u-alfa") });
  assert.equal(ok.resultado, "CONFERE", ok.motivos.join());
  const outro = conferirNotaDoEntregador({ ...NOTA({ documentoDestinatario: CNPJ_X }), ...aux.rotuloDe("u-alfa"), cnpjTomador: aux.cnpjsDe("u-alfa") });
  assert.deepEqual([outro.resultado, outro.motivos], ["DIVERGENTE", ["TOMADOR_DIFERENTE"]]);
  // sem CNPJ cadastrado e com nome que não bate: inconclusivo (como antes)
  const semCadastro = conferirNotaDoEntregador({ ...NOTA(), ...aux.rotuloDe("u-alfa"), cnpjTomador: [] });
  assert.equal(semCadastro.motivos.includes("TOMADOR_DIFERENTE"), false);
});

test("ID-8 unidade com MAIS de um CNPJ (matriz e filial): qualquer um cadastrado confere; o aprendido só vale sem cadastro; string continua aceita", () => {
  const doisCnpjs = [CNPJ_ALFA, CNPJ_BETA];
  assert.equal(conferirNotaDoEntregador({ ...NOTA({ documentoDestinatario: CNPJ_BETA }), cnpjTomador: doisCnpjs }).resultado, "CONFERE");
  assert.equal(conferirNotaDoEntregador({ ...NOTA({ documentoDestinatario: CNPJ_X }), cnpjTomador: doisCnpjs }).motivos.includes("TOMADOR_DIFERENTE"), true);
  assert.equal(conferirNotaDoEntregador({ ...NOTA(), cnpjTomador: CNPJ_ALFA }).resultado, "CONFERE", "texto único (contrato antigo)");
  assert.equal(conferirNotaDoEntregador({ ...NOTA({ documentoDestinatario: CNPJ_X }), cnpjTomador: null, tomadorAprendido: CNPJ_X }).resultado, "CONFERE", "sem cadastro: vale o aprendido");
  assert.equal(conferirNotaDoEntregador({ ...NOTA({ documentoDestinatario: CNPJ_X }), cnpjTomador: [CNPJ_ALFA], tomadorAprendido: CNPJ_X }).motivos.includes("TOMADOR_DIFERENTE"), true, "o cadastro tem precedência sobre o aprendido");
});

const lida = (unidadeId, nome, documento) => ({ unidadeId, leitura: { tipoDocumento: "NOTA_FISCAL", pagador: nome, documentoDestinatario: documento } });
test("ID-9 sugestões de cadastro: só com nome = razão social cadastrada, documento ÚNICO e ocorrências suficientes; sempre exige confirmação humana; nada é gravado", () => {
  const semDoc = { ...BETA, documentos: [], pagadores: { nomes: ["beta produtos ltda"], documentos: [] } };
  const leituras = [lida("u-beta", "BETA PRODUTOS LTDA", CNPJ_BETA), lida("u-beta", "Beta Produtos Ltda", CNPJ_BETA), lida("u-beta", "BETA PRODUTOS LTDA", CNPJ_BETA), lida("u-alfa", "Alfa Alimentos Ltda", CNPJ_ALFA)];
  const [a, b] = sugerirDocumentosDasUnidades({ unidades: [ALFA, semDoc], leituras });
  assert.deepEqual([a.situacao, a.jaCadastrados], ["JA_CADASTRADO", 1]);
  assert.deepEqual([b.situacao, b.documento, b.ocorrencias, b.dvValido, b.exigeConfirmacaoHumana], ["SUGERIDO", CNPJ_BETA, 3, true, true]);
  assert.equal(sugerirDocumentosDasUnidades({ unidades: [semDoc], leituras: leituras.slice(0, 2) })[0].situacao, "EVIDENCIA_INSUFICIENTE");
  const conflito = [...leituras, lida("u-beta", "BETA PRODUTOS LTDA", CNPJ_X)];
  assert.equal(sugerirDocumentosDasUnidades({ unidades: [semDoc], leituras: conflito })[0].situacao, "EVIDENCIA_CONFLITANTE");
  assert.equal(sugerirDocumentosDasUnidades({ unidades: [semDoc], leituras: [lida("u-beta", "OUTRA EMPRESA LTDA", CNPJ_X), lida("u-beta", "OUTRA EMPRESA LTDA", CNPJ_X), lida("u-beta", "OUTRA EMPRESA LTDA", CNPJ_X)] })[0].motivo, "NOME_LIDO_NAO_BATE_COM_O_CADASTRO", "nome diferente do cadastrado: nunca sugere");
  assert.equal(sugerirDocumentosDasUnidades({ unidades: [semDoc], leituras: [] })[0].motivo, "SEM_NOTAS_LIDAS");
});
