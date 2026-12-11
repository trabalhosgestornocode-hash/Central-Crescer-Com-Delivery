// Centro de Importações 3.0 — DUAS EMPRESAS usando o Centro ao mesmo tempo (05/12/2026). Núcleo real, fila de pesados real,
// e o MESMO padrão de nova tentativa da tela (SERVIDOR_OCUPADO → espera e tenta de novo; nada foi lido nem gravado na recusa).
// Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ACOES_PESADAS, criarLimiteDePesados } from "../../src/modules/fv2-integracao/limiteDePesados.js";
import { ORG_A, ORG_B, UNI_A, UNI_B, ctx, montar } from "./helpers/cenario.js";
import { unicredExtrato } from "./helpers/arquivos.js";

const extrato = (sufixo, dia) => unicredExtrato({ saldoInicial: 10000, lancamentos: [{ data: `${String(dia).padStart(2, "0")}/09/2026`, historico: `PIX SINTETICO ${sufixo}`, valor: 5000 + dia }, { data: `${String(dia + 1).padStart(2, "0")}/09/2026`, historico: `TARIFA SINTETICA ${sufixo}`, valor: -(100 + dia) }] });

test("CC-1 duas empresas enviando lotes ao mesmo tempo: uma operação pesada por vez, quem chega na hora errada espera a vez e conclui; cada empresa só vê o que é dela; reenvio não duplica", async () => {
  const { nucleo: n } = montar();
  const limite = criarLimiteDePesados({ esperaMaximaMs: 5000 });
  let recusas = 0, emParalelo = 0, picoParalelo = 0;
  // Rota como na plataforma: ações pesadas passam pela fila; a resposta de recusa é SERVIDOR_OCUPADO (HTTP 503).
  const rota = async (c, acao, corpo) => {
    try {
      return { ok: true, dados: await limite.executar(ACOES_PESADAS[acao] ?? "consulta", async () => {
        emParalelo += 1; picoParalelo = Math.max(picoParalelo, emParalelo);
        try { await new Promise((ok) => setTimeout(ok, 3)); return await ESCRITAS[acao].fazer(n, c, corpo); } finally { emParalelo -= 1; }
      }) };
    } catch (e) { if (e.codigo === "SERVIDOR_OCUPADO") { recusas += 1; return { ok: false, erro: "SERVIDOR_OCUPADO" }; } throw e; }
  };
  // Cliente como a tela: tenta de novo enquanto o servidor estiver ocupado. A tela espera até ~2 min e meio (centroUnificado.js);
  // aqui o limite é por TEMPO (60 s), não por número de tentativas: no banco real cada importação leva mais que na memória,
  // e um teto de ~2,5 s fazia a empresa que chegou na hora errada desistir antes da vez dela (falha só no modo postgres).
  const post = async (c, acao, corpo) => {
    const ate = Date.now() + 60_000;
    for (let t = 1; ; t += 1) { const r = await rota(c, acao, corpo); if (r.ok || Date.now() >= ate) return r; await new Promise((ok) => setTimeout(ok, Math.min(2 * t, 50))); }
  };
  const operador = async (c, sufixo) => {
    const ids = [];
    for (let dia = 1; dia <= 9; dia += 2) {
      const corpo = { tipoRelatorio: "UNICRED_EXTRATO", periodoInicio: "2026-09-01", periodoFim: "2026-09-30", arquivoBase64: Buffer.from(extrato(sufixo, dia)).toString("base64"), nomeArquivo: `extrato-${sufixo}-${dia}.csv` };
      const id = await post(c, "/importacao/identificar", { arquivoBase64: corpo.arquivoBase64, nomeArquivo: corpo.nomeArquivo });
      assert.equal(id.ok, true); assert.equal(id.dados.situacao, "IDENTIFICADO");
      const r = await post(c, "/importacao/receber", corpo);
      assert.equal(r.ok, true, "recebido depois de esperar a vez");
      ids.push(r.dados.importacao.id);
    }
    return ids;
  };
  const A = ctx(ORG_A, UNI_A), B = ctx(ORG_B, UNI_B);
  const [idsA, idsB] = await Promise.all([operador(A, "EMPRESA-A"), operador(B, "EMPRESA-B")]);
  assert.equal(picoParalelo, 1, "nunca duas operações pesadas ao mesmo tempo");
  assert.ok(recusas > 0, "houve disputa real pela vez (e ela foi resolvida esperando)");
  const hA = (await CONSULTAS["/centro-importacoes"](n, A)).historico.map((h) => h.id);
  const hB = (await CONSULTAS["/centro-importacoes"](n, B)).historico.map((h) => h.id);
  assert.deepEqual(new Set(hA), new Set(idsA), "empresa A vê só as dela");
  assert.deepEqual(new Set(hB), new Set(idsB), "empresa B vê só as dela");
  // Reenvio do mesmo arquivo pela outra empresa: é OUTRA importação (escopo diferente); pela mesma: a mesma.
  const corpo = { tipoRelatorio: "UNICRED_EXTRATO", periodoInicio: "2026-09-01", periodoFim: "2026-09-30", arquivoBase64: Buffer.from(extrato("EMPRESA-A", 1)).toString("base64"), nomeArquivo: "x.csv" };
  const deNovo = await post(A, "/importacao/receber", corpo);
  assert.deepEqual([deNovo.dados.repetido, deNovo.dados.importacao.id], [true, idsA[0]]);
  const naOutra = await post(B, "/importacao/receber", corpo);
  assert.equal(naOutra.dados.repetido, false);
  assert.ok(!idsA.includes(naOutra.dados.importacao.id));
});
