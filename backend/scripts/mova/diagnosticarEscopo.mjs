// DIAGNÓSTICO PRÉVIO (somente leitura): compara as unidades ativas no MOVA (banco) com a lista fechada MOVA_OPERACAO_UNIDADES e as políticas
// de autonomia. Rode ANTES de ativar uma unidade e ANTES de publicar a configuração:  node scripts/mova/diagnosticarEscopo.mjs
// Sai com código 1 se houver divergência (use como verificação prévia de publicação). Nunca altera o banco nem a configuração.
import pg from "pg";
import { diagnosticarEscopoDaOperacao } from "../../src/modules/fv2-integracao/mova.js";

const lista = String(process.env.MOVA_OPERACAO_UNIDADES ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, options: "-c default_transaction_read_only=on" });
await c.connect();
try {
  const sg = (await c.query("select unidade_id from mova.unidade_sem_grupo where ativo")).rows.map((r) => r.unidade_id);
  const gr = (await c.query("select distinct gu.unidade_id from mova.grupo_unidade gu join mova.grupo_autorizado g using (grupo_jid) where g.ativo")).rows.map((r) => r.unidade_id);
  const pol = (await c.query("select distinct unidade_id from mova.politica_autonomia where revogada_em is null")).rows.map((r) => r.unidade_id);
  const d = diagnosticarEscopoDaOperacao({ ativasNoBanco: [...new Set([...sg, ...gr])], listaAutorizada: lista, unidadesComPolitica: pol });
  console.log(JSON.stringify({ ok: d.ok, ativas: new Set([...sg, ...gr]).size, naLista: lista.length, problemas: d.problemas }, null, 2));
  process.exitCode = d.ok ? 0 : 1;
} finally { await c.end(); }
