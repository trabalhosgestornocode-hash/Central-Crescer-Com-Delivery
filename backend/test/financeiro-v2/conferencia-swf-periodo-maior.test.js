// 03 de período maior que as fatias do 76: o aviso "sem 03" some e a conferência agregada aparece. Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { leituraDoSwf } from "../../src/modules/financeiro-v2/aplicacao/conferenciaSwf.js";

const imp = (id, tipoRelatorio, periodoInicio, periodoFim) => ({ id, tipoRelatorio, periodoInicio, periodoFim, estado: "IMPORTADO", criadoEm: id });
const canal = (importacaoId, canal, valorCentavos) => ({ id: `${importacaoId}-${canal}`, importacaoId, situacao: "ATIVO", tipoRegistro: "TOTAL_CANAL", valorCentavos, dataReferencia: "2026-11-01", dados: { canal, quantidade: 1 } });
const forma = (importacaoId, grupo, formaPagamento, valorCentavos) => ({ id: `${importacaoId}-${grupo}-${formaPagamento}`, importacaoId, situacao: "ATIVO", tipoRegistro: "TOTAL_FORMA", valorCentavos, dataReferencia: "2026-11-01", dados: { grupo, formaPagamento } });

test("76 em fatias (01–17, 18–23, 24–29) com 03 de 01–29: sem aviso de ausência; conferência agregada fecha", async () => {
  const importacoes = [imp("a", "SWF_CANAIS", "2026-11-01", "2026-11-17"), imp("b", "SWF_CANAIS", "2026-11-18", "2026-11-23"), imp("c", "SWF_CANAIS", "2026-11-24", "2026-11-29"), imp("d", "SWF_PAGAMENTOS", "2026-11-01", "2026-11-29")];
  const registros = [canal("a", "BALCAO", 1000), canal("b", "BALCAO", 500), canal("c", "BALCAO", 250), canal("a", "IFOOD", 300), canal("b", "IFOOD", 100), canal("c", "IFOOD", 50),
    forma("d", "RECEBIDO_PELA_LOJA", "PIX", 1750), forma("d", "PLATAFORMA_IFOOD", "APP", 450)];
  const propostas = ["a", "b", "c"].map((i) => ({ importacaoId: i, comando: { canal: "BALCAO" }, estado: "APLICADA" }));
  const tx = { listar: async (_cx, tipo) => (tipo === "IMPORTACAO" ? importacoes : tipo === "REGISTRO_FONTE" ? registros : tipo === "PROPOSTA" ? propostas : []) };
  const l = await leituraDoSwf(tx, {}, { inicio: "2026-11-01", fim: "2026-11-30" });
  assert.ok(l.periodos.every((p) => !p.formas && p.formasEmPeriodoMaior?.importacaoId === "d"), "todas as fatias sabem que o 03 maior as cobre");
  assert.equal(l.agregados.length, 1);
  const [a] = l.agregados;
  assert.deepEqual(a.fatias.map((f) => f.importacaoId), ["a", "b", "c"]);
  const por = Object.fromEntries(a.comparacoes.map((c) => [c.codigo, c]));
  assert.equal(por.RECEBIDO_PELA_LOJA_X_BALCAO.diferencaCentavos, 0, "1750 × (1000+500+250)");
  assert.equal(por.IFOOD_76_X_03.diferencaCentavos, 0, "450 × (300+100+50)");
  assert.equal(por.TOTAL_76_X_03.aCentavos, 2200);
});

test("lacuna entre as fatias do 76: nenhuma conferência agregada é inventada", async () => {
  const importacoes = [imp("a", "SWF_CANAIS", "2026-11-01", "2026-11-17"), imp("c", "SWF_CANAIS", "2026-11-24", "2026-11-29"), imp("d", "SWF_PAGAMENTOS", "2026-11-01", "2026-11-29")];
  const registros = [canal("a", "BALCAO", 1000), canal("c", "BALCAO", 250), forma("d", "RECEBIDO_PELA_LOJA", "PIX", 1250)];
  const propostas = ["a", "c"].map((i) => ({ importacaoId: i, comando: { canal: "BALCAO" }, estado: "APLICADA" }));
  const tx = { listar: async (_cx, tipo) => (tipo === "IMPORTACAO" ? importacoes : tipo === "REGISTRO_FONTE" ? registros : tipo === "PROPOSTA" ? propostas : []) };
  const l = await leituraDoSwf(tx, {}, { inicio: "2026-11-01", fim: "2026-11-30" });
  assert.deepEqual(l.agregados, []);
});
