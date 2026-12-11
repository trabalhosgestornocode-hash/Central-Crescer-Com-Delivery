import test from "node:test";
import assert from "node:assert/strict";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";

const SO_CENTRAL = ["/conciliacao-bancaria/vincular-comprovadas", "/conciliacao-bancaria/desfazer", "/conciliacao-bancaria/classificar", "/conciliacao-bancaria/divergencia", "/conciliacao-bancaria/comprovante", "/conciliacao-bancaria/registrar-linha", "/propostas/vincular-pagamento", "/propostas/marcar-nova"];
const COMPARTILHADAS = ["/obrigacoes/vincular-extrato", "/obrigacoes/vincular-extrato-agrupado", "/obrigacoes/pagar", "/obrigacoes/pagar-agrupado", "/obrigacoes/reverter-baixa-agrupada", "/obrigacoes/estornar-baixa"];
const ID = "11111111-1111-4111-8111-111111111111";
const corpo = { proposta: ID, conta: ID, inicio: "2026-11-01", fim: "2026-11-30", propostas: ID, justificativa: "x", movimentacoes: [ID], obrigacao: ID, obrigacoes: ID, movimentacao: ID, versao: "1", valor: "1,00", classificacao: "X", motivo: "x", documento: ID };
const nucleoEspiao = () => { const chamadas = []; return { chamadas, n: new Proxy({}, { get: (_, nome) => (...a) => { chamadas.push(String(nome)); return { ok: true }; } }) }; };
const comEnv = async (env, fn) => { const ant = { ...process.env }; Object.assign(process.env, env); try { return await fn(); } finally { for (const k of Object.keys(env)) { if (ant[k] === undefined) delete process.env[k]; else process.env[k] = ant[k]; } } };
const tentar = async (rota, c, b = corpo) => { const { n, chamadas } = nucleoEspiao(); try { await ESCRITAS[rota].fazer(n, c, b, {}); return { erro: null, chamadas }; } catch (e) { return { erro: e, chamadas }; } };
const LIG = { FV2_CONCILIACAO_INTELIGENTE: "1", FV2_CONCILIACAO_INTELIGENTE_USUARIOS: "dono" };

test("ESCRITAS=0 e usuário no recurso: toda escrita exclusiva da Central é recusada no servidor, sem tocar o núcleo", async () => {
  await comEnv({ ...LIG, FV2_CONCILIACAO_ESCRITAS: "0" }, async () => {
    for (const r of SO_CENTRAL) { const x = await tentar(r, { usuarioId: "dono" }); assert.equal(x.erro?.detalhes?.motivo ?? x.erro?.contexto?.motivo ?? x.erro?.motivo, "ESCRITA_DESLIGADA", r); assert.equal(x.chamadas.length, 0, r); }
  });
});
test("ESCRITAS=0: baixas compartilhadas só são recusadas quando marcadas com a origem da Central", async () => {
  await comEnv({ ...LIG, FV2_CONCILIACAO_ESCRITAS: "0" }, async () => {
    for (const r of COMPARTILHADAS) {
      const da = await tentar(r, { usuarioId: "dono" }, { ...corpo, origem: "central-conciliacao" }); assert.ok(da.erro, r); assert.equal(da.chamadas.length, 0, r);
      const de = await tentar(r, { usuarioId: "dono" }, corpo); assert.equal(de.erro?.message?.includes("somente leitura") ?? false, false, `${r}: outro módulo não pode ser afetado`);
    }
  });
});
test("ESCRITAS=0: quem não está no recurso não é afetado (comportamento de hoje preservado)", async () => {
  await comEnv({ ...LIG, FV2_CONCILIACAO_ESCRITAS: "0" }, async () => {
    for (const r of SO_CENTRAL) { const x = await tentar(r, { usuarioId: "outra-pessoa" }); assert.equal(x.erro?.message?.includes("somente leitura") ?? false, false, r); }
  });
});
test("ESCRITAS=1: as escritas voltam a passar para quem está no recurso", async () => {
  await comEnv({ ...LIG, FV2_CONCILIACAO_ESCRITAS: "1" }, async () => {
    for (const r of SO_CENTRAL) { const x = await tentar(r, { usuarioId: "dono" }); assert.equal(x.erro?.message?.includes("somente leitura") ?? false, false, r); }
  });
});
test("a marca de origem é aceita pelo contrato de campos das baixas compartilhadas", () => {
  for (const r of COMPARTILHADAS) assert.ok(ESCRITAS[r].campos.includes("origem"), r);
});
test("limite documentado: a origem é marca do cliente, não autorização — omitida ou alterada, a trava da Central não se aplica e valem só as permissões gerais do núcleo", async () => {
  await comEnv({ ...LIG, FV2_CONCILIACAO_ESCRITAS: "0" }, async () => {
    for (const r of COMPARTILHADAS) {
      for (const origem of [undefined, "", "CENTRAL-CONCILIACAO", "contas-a-pagar"]) {
        const x = await tentar(r, { usuarioId: "dono" }, { ...corpo, ...(origem === undefined ? {} : { origem }) });
        assert.equal(x.erro?.message?.includes("somente leitura") ?? false, false, `${r} origem=${origem}`);
      }
    }
  });
});
