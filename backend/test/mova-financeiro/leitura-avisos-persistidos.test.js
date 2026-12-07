// MOVA 3.0 — avisos de leitura documental PERSISTIDOS (campo, motivo, documento, versão, impacto, revisão), sem conteúdo sensível, e sem efeito em identidade/autonomia.
import assert from "node:assert/strict";
import { validarSaidaDaIa } from "../../src/modules/mova-financeiro/index.js";
import { DESCRITIVOS_TOLERADOS, IMPACTO_DO_DESCARTE, VERSAO_DO_CONTRATO_DE_LEITURA } from "../../src/modules/mova-financeiro/ia/contratos.js";
import { ALFA, ORG, base, cenario, gw, t } from "./helpers/operacao.js";

const SEGREDO = "DADO-SENSIVEL-NAO-PODE-VAZAR-";
const PIX = (extra = {}) => base({
  tipoDocumento: "COMPROVANTE_PAGAMENTO", intencao: "INFORMAR_PAGAMENTO", valorCentavos: 30000, dataPagamento: "2026-10-14", favorecido: "Fornecedor Sintético",
  pagador: "Loja Alfa Sintética", instituicao: "Banco Sintético", idTransacao: "E00000000202610141200SINTETICO01", ...extra,
});

t("LA-1 o aviso traz campo, motivo, tamanho, limite, impacto, revisão e versão do contrato — e NUNCA o conteúdo descartado", () => {
  const r = validarSaidaDaIa(PIX({ instituicaoDestino: `${SEGREDO}${"x".repeat(70)}`, descricaoCompra: "ok\u0000ruim" }));
  assert.ok(r.ok);
  const [a, b] = r.avisos;
  assert.deepEqual([a.campo, a.motivo, a.limite, a.impacto, a.exigeRevisao, a.versaoContrato], ["instituicaoDestino", "EXCEDE_LIMITE", 60, IMPACTO_DO_DESCARTE.instituicaoDestino.impacto, false, VERSAO_DO_CONTRATO_DE_LEITURA]);
  assert.deepEqual([b.campo, b.motivo, b.exigeRevisao], ["descricaoCompra", "CARACTERE_NULO", true]);
  assert.equal(a.tamanhoRecebido, SEGREDO.length + 70);
  assert.equal(JSON.stringify(r.avisos).includes(SEGREDO), false, "o texto descartado não vai para o aviso");
  assert.equal(JSON.stringify(r.saida).includes(SEGREDO), false);
});

t("LA-2 campos que identificam a empresa, decidem pagamento ou duplicidade NÃO são tolerados: inválido rejeita a leitura (nada é descartado em silêncio)", () => {
  const toleradosDescritivos = new Set(Object.keys(DESCRITIVOS_TOLERADOS));
  for (const decisivo of ["pagador", "documentoPagador", "documentoDestinatario", "unidadeSugerida", "favorecido", "valorCentavos", "dataPagamento", "idTransacao", "linhaDigitavel", "identificadorDocumento", "tipoDocumento", "situacaoTransacao"]) {
    assert.equal(toleradosDescritivos.has(decisivo), false, `${decisivo} não pode ser descartável`);
  }
  for (const [campo, valor] of [["pagador", "x".repeat(121)], ["documentoDestinatario", "y".repeat(41)], ["unidadeSugerida", "z".repeat(200)], ["idTransacao", "@@"]]) {
    assert.equal(validarSaidaDaIa(PIX({ [campo]: valor })).ok, false, `${campo} inválido rejeita a leitura`);
  }
});

t("LA-3 ponta a ponta: o aviso fica gravado na leitura da PROPOSTA (hash do documento, versão do contrato), sem o conteúdo; a decisão é a mesma de uma leitura sem o campo", async () => {
  const comAviso = await cenario({ responder: () => PIX({ instituicaoDestino: `${SEGREDO}${"x".repeat(70)}` }) });
  await comAviso.conta("2026-10-16", 30000);
  await comAviso.enviar(gw({ texto: "MOVA comprovante da alfa", doc: "%PDF comprovante sintético LA3" }));
  const semCampo = await cenario({ responder: () => PIX({ instituicaoDestino: null }) });
  await semCampo.conta("2026-10-16", 30000);
  await semCampo.enviar(gw({ texto: "MOVA comprovante da alfa", doc: "%PDF comprovante sintético LA3b" }));
  const [p] = await comAviso.mova.armazenamento.propostas.listar({ organizacaoId: ORG, unidadeId: ALFA });
  const [q] = await semCampo.mova.armazenamento.propostas.listar({ organizacaoId: ORG, unidadeId: ALFA });
  assert.equal(p.leitura.avisosDeLeitura.length, 1);
  const w = p.leitura.avisosDeLeitura[0];
  assert.deepEqual([w.campo, w.motivo, w.versaoContrato, typeof w.documento], ["instituicaoDestino", "EXCEDE_LIMITE", VERSAO_DO_CONTRATO_DE_LEITURA, "string"]);
  assert.equal(JSON.stringify(p).includes(SEGREDO), false, "nada do conteúdo descartado na proposta");
  assert.equal(q.leitura.avisosDeLeitura, undefined, "leitura limpa não tem aviso");
  // mesma decisão, mesma identificação e mesma conferência: o campo descartado não influencia
  const decisao = async (s) => { const h = await s.ultima(); return [h.decisao, h.motivo, h.organizacaoId, h.unidadeId]; };
  assert.deepEqual(await decisao(comAviso), await decisao(semCampo));
  assert.deepEqual([p.tipo, p.estado, p.unidadeId, p.valorCentavos, p.conciliacao?.situacao], [q.tipo, q.estado, q.unidadeId, q.valorCentavos, q.conciliacao?.situacao]);
  assert.deepEqual(p.autonomia ?? null, q.autonomia ?? null, "a autonomia financeira não muda com o campo descartado");
});
