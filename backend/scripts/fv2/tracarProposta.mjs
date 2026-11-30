// Rastreia as consultas SQL de UMA aplicação de proposta (SAIPOS por pedido) no PostgreSQL local isolado. Dados sintéticos.
import { fileURLToPath } from "node:url";
const RAIZ = fileURLToPath(new URL("../../..", import.meta.url)).replaceAll("\\", "/").replace(/\/$/, "");
const B = "file:///" + RAIZ + "/backend/";
const pg = (await import(B + "node_modules/pg/lib/index.js")).default;
let registro = null;
const orig = pg.Client.prototype.query;
pg.Client.prototype.query = function (...a) { if (registro) { const t = String(a[0]?.text ?? a[0]).replace(/\s+/g, " "); const m = t.match(/ from (fv2_\w+) where (.{0,90})/); registro.push(m ? t.slice(0, 6) + " " + m[1] + " " + m[2] : t.slice(0, 40) + " linhas=" + ((t.match(/\), \(/g) ?? []).length + 1)); } return orig.apply(this, a); };
const { ctx, montar } = await import(B + "test/financeiro-v2/helpers/cenario.js");
const { xlsx } = await import(B + "test/financeiro-v2/helpers/formatos.js");
const { nucleo: n } = montar({ relogio: () => new Date("2026-11-28T12:00:00Z") });
const c = ctx();
const caixa = await n.configurarContaFinanceira(c, { tipo: "CAIXA_FISICO", nome: "Caixa" });
const CAB = ["Pedido", "Código da loja", "Nome da loja", "Tipo do pedido", "Turno", "Canal de venda", "Id do pedido no parceiro", "Número do pedido no parceiro", "Data da venda", "Consumidor", "Tem cupom", "Pagamento", "Está cancelado", "Motivo do cancelamento", "Itens", "Entrega", "Valor Entregador", "Entregador", "Bairro", "CEP", "Acréscimo", "Motivo de acréscimo", "Desconto", "Motivo do desconto", "Total", "Total taxa de serviço"];
const linhas = [];
const NP = Number(process.env.NP ?? 6); for (let i = 0; i < NP; i++) linhas.push(["Ficha", null, null, "F", "Dia", null, null, null, `0${1 + Math.floor(i / 60)}/11/2026 10:${String(i % 60).padStart(2, "0")}`, "Consumidor não identificado", "N", "Dinheiro", "N", null, 20, null, null, null, null, "", 0, "", 0, "", 20, 0]);
const r = await n.receberArquivoParaImportacao(c, { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_VENDAS", tipoMime: "application/octet-stream", conteudo: xlsx([{ nome: "Vendas por período", linhas: [CAB, ...linhas] }]), periodoInicio: "2026-11-01", periodoFim: "2026-11-02" });
const imp = (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? { aceitarPendencias: true, justificativa: "Sintético." } : {}) })).importacao;
registro = []; const g = await n.gerarPropostas(c, { importacaoId: imp.id, contaCaixaId: caixa.id });
console.log("gerarPropostas (6 pedidos):", registro.length, "consultas", JSON.stringify(g));
registro = null;
const ps = await n.listarPropostas(c, { importacaoId: imp.id, estado: "PROPOSTA" });
if (process.env.LOTE) {
  registro = []; const res = await n.aprovarEAplicarPropostasEmLote(c, { propostaIds: ps.map((x) => x.id), justificativa: "x" });
  console.log("LOTE", ps.length, "propostas:", registro.length, "consultas;", res.filter((x) => x.aplicada).length, "aplicadas");
  if (process.env.SEQ) registro.forEach((q, i) => console.log(i + 1, q.slice(0, 100))); const cont = new Map(); for (const q of registro) { const k = q; cont.set(k, (cont.get(k) ?? 0) + 1); }
  for (const [k, v] of [...cont].sort((a, b) => b[1] - a[1])) console.log(String(v).padStart(4), k);
  registro = null;
}
process.exit(0);
