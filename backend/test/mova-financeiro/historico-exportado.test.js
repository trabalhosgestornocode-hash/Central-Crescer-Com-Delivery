// AUDITORIA HISTÓRICA OFFLINE (10/12/2026) — dados SINTÉTICOS. A exportação do WhatsApp é lida localmente e casada pelo SHA-256
// com as mensagens da MOVA; nada é gravado, enfileirado ou enviado. Duplicidade só por evidência forte; valor + data nunca prova.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLASSIFICACAO, casarAnexos, chaveDeImportacao, chavesFortes, classificarItem, compararComExistentes, lerConversaExportada } from "../../src/modules/mova-financeiro/auditoria/historicoExportado.js";
import { auditarPasta, dentroDoRepositorio } from "../../scripts/mova/auditoriaHistoricaExportacao.mjs";

const sha = (t) => createHash("sha256").update(t).digest("hex");
const ANDROID = [
  "20/11/2026 09:15 - As mensagens e as chamadas são protegidas com a criptografia de ponta a ponta.",
  "20/11/2026 09:16 - Pessoa Sintética: IMG-20261120-WA0001.jpg (arquivo anexado)",
  "Vegetais loja sintética norte",
  "segunda linha da legenda",
  "21/11/2026 10:00 - Outra Pessoa: Subway saci? ou norte?",
  "21/11/2026 10:01 - Pessoa Sintética: DOC-20261121-WA0002.pdf (arquivo anexado)",
].join("\n");
const IOS = "[22/11/2026, 08:00:01] Pessoa Sintética: \u200e<anexado: 00000010-PHOTO-2026-11-22-08-00-01.jpg>\n[22/11/2026, 08:01:00] Pessoa Sintética: legenda solta";

test("HX-1 lê os formatos Android e iOS: data, remetente, anexo e legenda multilinha; mensagem de sistema descartada", () => {
  const a = lerConversaExportada(ANDROID);
  assert.equal(a.length, 3);
  assert.deepEqual([a[0].em, a[0].remetente, a[0].anexo, a[0].texto], ["2026-11-20 09:16", "Pessoa Sintética", "IMG-20261120-WA0001.jpg", "Vegetais loja sintética norte\nsegunda linha da legenda"]);
  assert.equal(a[2].anexo, "DOC-20261121-WA0002.pdf");
  const i = lerConversaExportada(IOS);
  assert.deepEqual([i[0].em, i[0].anexo, i[1].texto], ["2026-11-22 08:00", "00000010-PHOTO-2026-11-22-08-00-01.jpg", "legenda solta"]);
});

test("HX-2 casamento SÓ pelo SHA-256: casados, faltantes (não estão na exportação) e anexos sem registro na MOVA", () => {
  const mensagens = lerConversaExportada(ANDROID);
  const arquivos = [{ nome: "IMG-20261120-WA0001.jpg", sha256: sha("img1"), tamanhoBytes: 4 }, { nome: "DOC-20261121-WA0002.pdf", sha256: sha("pdf-novo"), tamanhoBytes: 8 }];
  const manifesto = [{ id: "evt-1", sha256: sha("img1") }, { id: "evt-2", sha256: sha("nao-exportado") }, { id: "evt-3", sha256: null }];
  const r = casarAnexos({ mensagens, arquivos, manifesto });
  assert.deepEqual(r.casados.map((c) => [c.id, c.arquivo, c.mensagemExportada?.texto.split("\n")[0]]), [["evt-1", "IMG-20261120-WA0001.jpg", "Vegetais loja sintética norte"]]);
  assert.deepEqual(r.faltantes.map((f) => [f.id, f.motivo]), [["evt-2", "ARQUIVO_NAO_ESTA_NA_EXPORTACAO"], ["evt-3", "SEM_HASH_REGISTRADO"]]);
  assert.deepEqual(r.semRegistroNaMova.map((x) => x.nome), ["DOC-20261121-WA0002.pdf"], "arquivo anterior à MOVA: entra na prévia, nunca é presumido");
});

test("HX-3 duplicidade: transação, linha digitável e hash são prova; favorecido+valor+competência é possível; só valor é fraca", () => {
  const ex = [{ id: "o1", idTransacao: "E0000000020261208SINTETICO01", valorCentavos: 4300, situacao: "ABERTA" }, { id: "o2", linhaDigitavel: "00190.00009 01234.567891 23456.789012 3 45670000077700", valorCentavos: 77700 },
    { id: "o3", documentoFavorecido: "11.222.333/0001-81", valorCentavos: 41000, competencia: "2026-11" }, { id: "o4", valorCentavos: 11111 }];
  assert.equal(compararComExistentes({ idTransacao: "E0000000020261208 SINTETICO01" }, ex).tipo, "DUPLICADO_CERTO");
  assert.equal(compararComExistentes({ linhaDigitavel: "00190000090123456789123456789012345670000077700" }, ex).com.id, "o2");
  assert.equal(compararComExistentes({ documentoFavorecido: "11222333000181", valorCentavos: 41000, competencia: "2026-11" }, ex).tipo, "POSSIVEL_DUPLICIDADE");
  assert.equal(compararComExistentes({ valorCentavos: 11111, dataPagamento: "2026-12-10" }, ex).tipo, "POSSIVEL_DUPLICIDADE_FRACA", "valor + data nunca prova identidade");
  assert.equal(compararComExistentes({ valorCentavos: 1 }, ex).tipo, "SEM_COINCIDENCIA");
  assert.deepEqual(chavesFortes({ sha256: "x" }), [], "hash inválido não vira chave");
});

test("HX-4 classificação: sem unidade ⇒ vínculo pendente; sem valor ⇒ insuficiente (nunca R$ 0,00); comprovante da conta aberta ⇒ paga; pago por outra empresa; agendamento não é liquidação; cancelada ⇒ possível duplicidade", () => {
  assert.equal(classificarItem({ valorCentavos: 100 }, { unidadeConfirmada: false }).classificacao, CLASSIFICACAO.VINCULO_PENDENTE);
  assert.equal(classificarItem({ valorCentavos: null }, { unidadeConfirmada: true }).classificacao, CLASSIFICACAO.DOCUMENTO_INSUFICIENTE);
  const aberta = [{ id: "a1", idTransacao: "E0000000020261208SINTETICO02", situacao: "ABERTA", valorCentavos: 2700 }];
  assert.deepEqual(classificarItem({ valorCentavos: 2700, tipoDocumento: "COMPROVANTE_PAGAMENTO", idTransacao: "E0000000020261208SINTETICO02" }, { existentes: aberta, unidadeConfirmada: true }), { classificacao: CLASSIFICACAO.PAGA, motivo: "COMPROVANTE_DE_CONTA_EXISTENTE", com: "a1" });
  const pago = { valorCentavos: 66600, tipoDocumento: "COMPROVANTE_PAGAMENTO", situacaoTransacao: "CONCLUIDA", dataPagamento: "2026-12-08" };
  assert.equal(classificarItem(pago, { unidadeConfirmada: true, pagadorDaUnidade: false }).classificacao, CLASSIFICACAO.OUTRA_EMPRESA);
  assert.equal(classificarItem(pago, { unidadeConfirmada: true, pagadorDaUnidade: true }).classificacao, CLASSIFICACAO.NOVA_COMPROVADA);
  assert.equal(classificarItem({ ...pago, situacaoTransacao: "AGENDADA" }, { unidadeConfirmada: true }).motivo, "AGENDAMENTO_OU_SEM_LIQUIDACAO");
  assert.equal(classificarItem({ valorCentavos: 100, tipoDocumento: "BOLETO" }, { unidadeConfirmada: true }).motivo, "VENCIMENTO_NAO_COMPROVADO", "data da mensagem nunca vira vencimento");
  const cancelada = [{ id: "c1", idTransacao: "E0000000020261128SINTETICO03", situacao: "CANCELADA", valorCentavos: 41000 }];
  assert.equal(classificarItem({ ...pago, valorCentavos: 41000, idTransacao: "E0000000020261128SINTETICO03" }, { existentes: cancelada, unidadeConfirmada: true }).motivo, "IGUAL_A_REGISTRO_CANCELADO");
});

test("HX-5 chave de importação estável (reprocessar não duplica) e exige unidade e evidência rastreável", () => {
  const d = { idTransacao: "E0000000020261208SINTETICO04", mensagemId: "M1" };
  assert.equal(chaveDeImportacao(d, { unidadeId: "u1" }), chaveDeImportacao({ ...d, mensagemId: "M2" }, { unidadeId: "u1" }), "a mesma conta citada em várias mensagens gera a mesma chave");
  assert.throws(() => chaveDeImportacao(d, { unidadeId: null }));
  assert.throws(() => chaveDeImportacao({}, { unidadeId: "u1" }));
  assert.equal(chaveDeImportacao({ mensagemId: "M9" }, { unidadeId: "u1" }), "HIST:u1:MSG:M9");
});

test("HX-6 script: lê a pasta local, mede a cobertura e RECUSA gravar a prévia dentro do repositório", () => {
  const pasta = mkdtempSync(join(tmpdir(), "mova-export-"));
  writeFileSync(join(pasta, "Conversa do WhatsApp com Contas.txt"), ANDROID);
  writeFileSync(join(pasta, "IMG-20261120-WA0001.jpg"), "img1");
  const r = auditarPasta(pasta, [{ id: "evt-1", sha256: sha("img1") }]);
  assert.deepEqual([r.cobertura.primeira, r.cobertura.ultima, r.cobertura.anexos, r.casados.length], ["2026-11-20 09:16", "2026-11-21 10:01", 1, 1]);
  assert.equal(dentroDoRepositorio(join(process.cwd(), "previa.json")), true);
  assert.equal(dentroDoRepositorio(join(pasta, "previa.json")), false);
});

// ---------------------------------------------------------------------------------------------- Etapa 3: associação por evidência
import { FORCA, casarPorEvidencia, filtrarPeriodo } from "../../src/modules/mova-financeiro/auditoria/historicoExportado.js";

const conversaEv = [
  "25/11/2026 10:15 - Pessoa Sintética A: ‎<anexado: 00000012-PHOTO-2026-11-25-10-15-33.jpg>",
  "boleto sintético da loja norte",
  "25/11/2026 10:16 - Pessoa Sintética B: ‎<anexado: 00000013-PHOTO-2026-11-25-10-16-02.jpg>",
  "outra coisa",
  "26/11/2026 09:00 - Pessoa Sintética A: ‎<anexado: DOC-20261126-WA0001.pdf>",
  "26/11/2026 09:00 - Pessoa Sintética A: ‎<anexado: DOC-20261126-WA0002.pdf>",
  "10/11/2026 08:00 - Pessoa Sintética C: ‎<anexado: 00000001-PHOTO-2026-11-10-08-00-00.jpg>",
].join("\n");

test("HE-EV-1 sem hash: data/hora + remetente + legenda + nome + tipo ⇒ PROVAVEL, mas só PROPOSTA (nunca comprovada)", () => {
  const mensagens = lerConversaExportada(conversaEv);
  const [r] = casarPorEvidencia({ mensagens, anexosLivres: mensagens.filter((m) => m.anexo).map((m) => m.anexo),
    faltantes: [{ id: "evt-9", em: "2026-11-25T13:15:40.000Z", remetente: "Pessoa Sintética A", legenda: "Boleto sintético da loja Norte", mime: "image/jpeg" }] });
  assert.equal(r.forca, FORCA.PROVAVEL);
  assert.equal(r.comprovada, false);
  assert.equal(r.situacao, "PROPOSTA_REVISAO_HUMANA");
  assert.equal(r.candidatos[0].anexo, "00000012-PHOTO-2026-11-25-10-15-33.jpg");
  assert.deepEqual(r.candidatos[0].evidencias.sort(), ["DATA_HORA", "LEGENDA", "NOME_ARQUIVO", "REMETENTE", "TIPO"]);
});

test("HE-EV-2 dois anexos iguais no mesmo minuto ⇒ AMBIGUA; só data ⇒ FRACA; nada perto ⇒ SEM_CANDIDATO", () => {
  const mensagens = lerConversaExportada(conversaEv);
  const livres = mensagens.filter((m) => m.anexo).map((m) => m.anexo);
  const [amb, fraca, nada] = casarPorEvidencia({ mensagens, anexosLivres: livres, faltantes: [
    { id: "a", em: "2026-11-26T12:00:10.000Z", remetente: "Pessoa Sintética A", mime: "application/pdf" },
    { id: "b", em: "2026-11-25T13:16:30.000Z" },
    { id: "c", em: "2026-12-01T12:00:00.000Z", remetente: "Pessoa Sintética A" },
  ] });
  assert.equal(amb.forca, FORCA.AMBIGUA); assert.equal(amb.candidatos.length, 2);
  assert.equal(fraca.forca, FORCA.FRACA);
  assert.equal(nada.forca, FORCA.SEM_CANDIDATO);
  assert.ok([amb, fraca, nada].every((x) => x.comprovada === false));
});

test("HE-EV-3 anexo já casado pelo hash não é candidato; período livre inclui datas anteriores a 22/11", () => {
  const mensagens = lerConversaExportada(conversaEv);
  const [r] = casarPorEvidencia({ mensagens, anexosLivres: [], faltantes: [{ id: "x", em: "2026-11-25T13:15:40.000Z", remetente: "Pessoa Sintética A" }] });
  assert.equal(r.forca, FORCA.SEM_CANDIDATO);
  const antes = filtrarPeriodo(mensagens, { inicio: "2026-11-01", fim: "2026-11-21" });
  assert.deepEqual(antes.map((m) => m.anexo), ["00000001-PHOTO-2026-11-10-08-00-00.jpg"]);
  assert.equal(filtrarPeriodo(mensagens, {}).length, mensagens.length);
});

test("HE-EV-4 pasta: período anterior à MOVA vira só anexo para classificar; a prévia traz porEvidencia sem casar nada sem hash", () => {
  const pasta = mkdtempSync(join(tmpdir(), "mova-export-ev-"));
  writeFileSync(join(pasta, "Conversa sintética.txt"), conversaEv);
  for (const nome of ["00000012-PHOTO-2026-11-25-10-15-33.jpg", "00000001-PHOTO-2026-11-10-08-00-00.jpg"]) writeFileSync(join(pasta, nome), `bytes ${nome}`);
  const r = auditarPasta(pasta, [{ id: "evt-9", sha256: sha("recomprimido"), em: "2026-11-25T13:15:40.000Z", remetente: "Pessoa Sintética A", legenda: "boleto sintético da loja norte", mime: "image/jpeg" }], { inicio: "2026-11-01" });
  assert.equal(r.casados.length, 0, "sem hash igual, nada é casado");
  assert.equal(r.porEvidencia[0].forca, FORCA.PROVAVEL);
  assert.equal(r.porEvidencia[0].comprovada, false);
  assert.ok(r.semRegistroNaMova.some((a) => a.nome.startsWith("00000001")), "anexo de antes da MOVA aparece para classificação");
  assert.deepEqual(r.periodo, { inicio: "2026-11-01", fim: null });
});
