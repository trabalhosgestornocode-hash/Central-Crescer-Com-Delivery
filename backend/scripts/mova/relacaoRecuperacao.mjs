// RELAÇÃO DE RECUPERAÇÃO (somente leitura): lista as mensagens de um período e o que existe de cada uma no MOVA, confrontando com o
// registro do gateway quando fornecido (--gateway arquivo.json = [{"id":"...","em":"...","deMim":false}]). NÃO reprocessa, NÃO grava e NÃO envia.
// Uso:  node scripts/mova/relacaoRecuperacao.mjs --de 2026-12-11T19:17:00Z --ate 2026-12-11T19:42:00Z [--gateway g.json]
// A saída é para CONFERÊNCIA HUMANA; qualquer recuperação passa pelos mecanismos de idempotência e autorização existentes.
import fs from "node:fs";
import pg from "pg";
import { classificarMensagens } from "../../src/modules/fv2-integracao/movaSaude.js";

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const de = arg("de"); const ate = arg("ate");
if (!de || !ate || Number.isNaN(Date.parse(de)) || Number.isNaN(Date.parse(ate))) { console.error("Informe --de e --ate (ISO)."); process.exit(2); }
const gateway = arg("gateway") ? JSON.parse(fs.readFileSync(arg("gateway"), "utf8")) : undefined;
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, options: "-c default_transaction_read_only=on" });
await c.connect();
try {
  const eventos = (await c.query("select evento_id, mensagem_id from mova.evento where recebido_em >= $1 and recebido_em < $2", [de, ate])).rows;
  const ids = eventos.map((e) => e.evento_id);
  const pendentes = (await c.query("select mensagem_id, resolvida_em from mova.mensagem_pendente where criada_em >= $1 and criada_em < $2", [de, ate])).rows;
  const respostas = ids.length ? (await c.query("select evento_id from mova.resposta where evento_id = any($1::uuid[])", [ids])).rows : [];
  const propostas = ids.length ? (await c.query("select evento_id, id, estado from mova.proposta where evento_id = any($1::uuid[])", [ids])).rows : [];
  const r = classificarMensagens({ gateway, eventos, pendentes, respostas, propostas });
  console.log(JSON.stringify({ periodo: { de, ate }, gatewayInformado: Boolean(gateway), resumo: r.resumo, reprocessamentoAutomatico: false, linhas: r.linhas }, null, 2));
} finally { await c.end(); }
