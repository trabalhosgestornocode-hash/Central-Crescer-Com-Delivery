// Diagnóstico do PREPARO de uma importação (receber, confirmar, gerar propostas): tempo e consultas por fase e as formas de SQL mais repetidas.
// Só PostgreSQL local isolado e dados SINTÉTICOS. Uso (pasta backend): FV2_REPOSITORIO=postgres FV2_PG_DIR=… FV2_PG_PORTA=… node scripts/fv2/benchPreparo.mjs [latência ms] [vendas] [vendas por dia]
// Bancada LOCAL do lote de propostas (doc 51). Só PostgreSQL local isolado (FV2_REPOSITORIO=postgres, banco de
// scripts/fv2-banco-teste.mjs) e dados 100% SINTÉTICOS: aplica vendas por pedido pela rota de lote e mede consultas por
// venda, tempo por lote, falhas, repetição e duplicidade. A latência simulada (ms por consulta) imita a distância até o banco.
// Uso (na pasta backend):  FV2_REPOSITORIO=postgres node scripts/fv2/benchLote.mjs [latência ms] [vendas] [vendas por dia] [raiz do repo]
import { fileURLToPath } from "node:url";
const [LAT = "0", N = "480", POR_DIA = "60", RAIZ = fileURLToPath(new URL("../../..", import.meta.url)).replaceAll("\\", "/").replace(/\/$/, "")] = process.argv.slice(2);
const B = "file:///" + RAIZ + "/backend/";
const pg = (await import(B + "node_modules/pg/lib/index.js")).default;
let consultas = 0; const latencia = Number(LAT);
const orig = pg.Client.prototype.query;
const formas_sql = new Map(); let fase = "-";
pg.Client.prototype.query = function (...a) { consultas++; { const t = typeof a[0] === "string" ? a[0] : (a[0]?.text ?? ""); const k = fase + " | " + t.replace(/s+/g, " ").replace(/$d+/g, "$").replace(/d+/g, "#").slice(0, 110); formas_sql.set(k, (formas_sql.get(k) ?? 0) + 1); } if (!latencia) return orig.apply(this, a); return new Promise((ok) => setTimeout(ok, latencia)).then(() => orig.apply(this, a)); };
const { ctx, montar } = await import(B + "test/financeiro-v2/helpers/cenario.js");
const { xlsx } = await import(B + "test/financeiro-v2/helpers/formatos.js");
const { ESCRITAS } = await import(B + "src/modules/fv2-integracao/escritas.js");
const { nucleo: n } = montar({ relogio: () => new Date("2026-11-28T12:00:00Z") });
const c = ctx();
const tPrep0 = performance.now();
const caixa = await n.configurarContaFinanceira(c, { tipo: "CAIXA_FISICO", nome: "Caixa" });
const CAB = ["Pedido", "Código da loja", "Nome da loja", "Tipo do pedido", "Turno", "Canal de venda", "Id do pedido no parceiro", "Número do pedido no parceiro", "Data da venda", "Consumidor", "Tem cupom", "Pagamento", "Está cancelado", "Motivo do cancelamento", "Itens", "Entrega", "Valor Entregador", "Entregador", "Bairro", "CEP", "Acréscimo", "Motivo de acréscimo", "Desconto", "Motivo do desconto", "Total", "Total taxa de serviço"];
const formas = ["Débito Master", "Crédito Visa", "Pago Online via Pix", "Dinheiro", "Débito Elo"];
const linhas = []; const dias = Math.ceil(Number(N) / Number(POR_DIA));
for (let i = 0; i < Number(N); i++) { const dia = String(1 + Math.floor(i / Number(POR_DIA))).padStart(2, "0"); const m = i % Number(POR_DIA); linhas.push(["Ficha", null, null, "F", "Dia", null, null, null, `${dia}/11/2026 ${String(10 + Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, "Consumidor não identificado", "N", formas[i % 5], "N", null, 10 + (i % 40), null, null, null, null, "", 0, "", 0, "", 10 + (i % 40), 0]); }
const conteudo = xlsx([{ nome: "Vendas por período", linhas: [CAB, ...linhas] }]);
const medir = async (nome, fn) => { fase = nome; const q0 = consultas; const t0 = performance.now(); const r = await fn(); return [r, { fase: nome, segundos: +((performance.now() - t0) / 1000).toFixed(1), consultas: consultas - q0 }]; };
const fases = [];
const [r, f1] = await medir("1-receber", () => n.receberArquivoParaImportacao(c, { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_VENDAS", tipoMime: "application/octet-stream", conteudo, periodoInicio: "2026-11-01", periodoFim: `2026-11-${String(dias).padStart(2, "0")}` })); fases.push(f1);
const [imp, f2] = await medir("2-confirmar", async () => (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? { aceitarPendencias: true, justificativa: "Sintético." } : {}) })).importacao); fases.push(f2);
const [, f3] = await medir("3-gerar", () => n.gerarPropostas(c, { importacaoId: imp.id, contaCaixaId: caixa.id })); fases.push(f3);
const topo = [...formas_sql.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => v + " × " + k);
console.log(JSON.stringify({ latenciaMs: latencia, vendas: Number(N), fases, topo }, null, 1));
process.exit(0);
